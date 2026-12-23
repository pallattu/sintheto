import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { summarizeAppReview } from './app-review.mjs';
import { acceptAuthoringResponse, createAuthoringRequest } from './authoring.mjs';
import { publishRelease, releaseDefinitions } from './releases.mjs';
import { generateFictionalPreviewData } from './studio-builder-fixtures.mjs';
import { rehearseWorkflowRules } from './studio-builder-rules.mjs';

const UNSUPPORTED_PATTERNS = [
  { re: /\b(?:arbitrary|custom)\s+(?:javascript|js|code|script)\b/i, reason: 'Sintheto blueprints are declarative JSON and do not execute custom scripts.' },
  { re: /\b(?:live\s+)?(?:stripe|credit\s+cards?|card\s+charges?|wire\s+transfers?|payment\s+processing)\b/i, reason: 'Direct payment processing is not a built-in runtime capability; use an approved connector pack instead.' },
  { re: /\b(?:native\s+ios|native\s+android|swift|kotlin)\b/i, reason: 'Sintheto renders responsive web interfaces from JSON blueprints rather than generating native mobile apps.' }
];

export function analyzeBriefAmbiguities(brief) {
  const text = String(brief ?? '').trim();
  const questions = [];
  const unsupportedReasons = [];
  let thresholdOperator = null;
  let thresholdAmount = null;

  for (const item of UNSUPPORTED_PATTERNS) {
    if (item.re.test(text)) unsupportedReasons.push(item.reason);
  }

  const amountMatch = /\$([0-9][0-9,]*(?:\.[0-9]{1,2})?)/.exec(text);
  if (amountMatch) {
    thresholdAmount = Number(amountMatch[1].replaceAll(',', ''));
    if (/\b(?:above|over|greater\s+than|more\s+than|exceeds?)\s+\$/i.test(text)) {
      thresholdOperator = 'gt';
    } else if (/\b(?:at\s+least|or\s+more|or\s+above|>=)\b/i.test(text)) {
      thresholdOperator = 'gte';
    } else {
      questions.push({
        id: 'threshold-operator',
        prompt: 'Should $' + thresholdAmount.toLocaleString('en-US') + ' trigger escalation when the amount is strictly above (>) or at least (>=) that value?',
        options: ['gt', 'gte']
      });
    }
  }

  if (/\b(?:budget|purchase|spend|expense|procurement)\b/i.test(text)) {
    if (!/\b(?:self[- ]?approv|different\s+reviewer|separation\s+of\s+duties)\b/i.test(text)) {
      questions.push({
        id: 'self-approval',
        prompt: 'Should requesters be prevented from approving their own submissions?',
        options: ['yes', 'no']
      });
    }
    if (/\b(?:department|team)\s+budget/i.test(text) && !/\b(?:hard\s+block|warn|track\s+only)\b/i.test(text)) {
      questions.push({
        id: 'budget-policy',
        prompt: 'When a request exceeds a department budget, should it be blocked or escalated for review?',
        options: ['block', 'escalate']
      });
    }
  }

  if (/\b(?:approv|review|escalat)\b/i.test(text) && !/\b(?:roles?|requester|manager|finance|reviewer|approver)\b/i.test(text)) {
    questions.push({
      id: 'roles',
      prompt: 'Which roles should submit requests and which roles should approve them?',
      options: ['requester-and-manager', 'department-and-finance']
    });
  }

  return {
    thresholdOperator,
    thresholdAmount,
    questions,
    unsupportedReasons
  };
}

function findWorkflow(definition, workflowId) {
  const pages = Array.isArray(definition?.pages)
    ? definition.pages
    : [{ id: 'home', blocks: Array.isArray(definition?.blocks) ? definition.blocks : [] }];
  for (const page of pages) {
    for (const block of page.blocks ?? []) {
      if (block?.type === 'workflow' && (!workflowId || block.id === workflowId)) return block;
      if (block?.type === 'layout' && Array.isArray(block.blocks)) {
        for (const child of block.blocks) {
          if (child?.type === 'workflow' && (!workflowId || child.id === workflowId)) return child;
        }
      }
    }
  }
  return null;
}

export function createConversationalAuthoringSession({ registry, propose = null } = {}) {
  if (!registry) throw new TypeError('A capability registry is required.');
  let modelFn = propose;
  let currentBrief = '';
  let answers = {};
  let pendingQuestions = [];
  let currentDraft = null;
  let history = [];
  let lastAnalysis = null;
  let publishedRelease = null;

  async function proposeDraft(goal, existing) {
    if (!modelFn) {
      return {
        kind: 'unsupported',
        reason: 'No model provider is currently connected. Reconnect a provider to propose new drafts or edits; published apps continue running normally.'
      };
    }
    const request = createAuthoringRequest({ goal, existing, registry });
    const response = await modelFn(request, { answers: { ...answers }, analysis: lastAnalysis });
    return acceptAuthoringResponse({ response, existing, registry });
  }

  function composeGoal(brief, collectedAnswers) {
    const entries = Object.entries(collectedAnswers);
    if (!entries.length) return brief;
    const summary = entries.map(([key, value]) => key + ': ' + value).join('; ');
    return brief + '\nClarified rules: ' + summary;
  }

  return {
    get state() {
      return {
        brief: currentBrief,
        connected: Boolean(modelFn),
        draft: currentDraft ? structuredClone(currentDraft) : null,
        pendingQuestions: [...pendingQuestions],
        answers: { ...answers },
        history: history.map(entry => ({ ...entry })),
        publishedRelease: publishedRelease ? { ...publishedRelease } : null
      };
    },

    async start(brief, { skipQuestions = false } = {}) {
      currentBrief = String(brief ?? '').trim();
      if (!currentBrief) throw new Error('Provide an application brief to start authoring.');
      answers = {};
      lastAnalysis = analyzeBriefAmbiguities(currentBrief);

      if (lastAnalysis.unsupportedReasons.length) {
        pendingQuestions = [];
        return {
          status: 'unsupported',
          reason: lastAnalysis.unsupportedReasons.join(' '),
          analysis: lastAnalysis,
          questions: []
        };
      }

      if (!skipQuestions && lastAnalysis.questions.length) {
        pendingQuestions = lastAnalysis.questions;
        return {
          status: 'needs-clarification',
          questions: [...pendingQuestions],
          analysis: lastAnalysis
        };
      }

      pendingQuestions = [];
      const result = await proposeDraft(currentBrief, undefined);
      if (result.kind === 'unsupported') {
        return { status: 'unsupported', reason: result.reason, analysis: lastAnalysis, questions: [] };
      }
      currentDraft = result.definition;
      history.push({ kind: 'create', goal: currentBrief, appId: currentDraft.id, at: new Date().toISOString() });
      return { status: 'draft', draft: structuredClone(currentDraft), analysis: lastAnalysis, questions: [] };
    },

    async answer(nextAnswers = {}) {
      if (!currentBrief) throw new Error('Start a session before answering clarifying questions.');
      answers = { ...answers, ...nextAnswers };
      if (nextAnswers['threshold-operator'] === 'gt' || nextAnswers['threshold-operator'] === 'gte') {
        lastAnalysis = { ...lastAnalysis, thresholdOperator: nextAnswers['threshold-operator'] };
      }
      pendingQuestions = pendingQuestions.filter(q => !Object.hasOwn(answers, q.id));
      if (pendingQuestions.length) {
        return { status: 'needs-clarification', questions: [...pendingQuestions], analysis: lastAnalysis };
      }
      const result = await proposeDraft(composeGoal(currentBrief, answers), undefined);
      if (result.kind === 'unsupported') {
        return { status: 'unsupported', reason: result.reason, analysis: lastAnalysis, questions: [] };
      }
      currentDraft = result.definition;
      history.push({ kind: 'create', goal: composeGoal(currentBrief, answers), appId: currentDraft.id, at: new Date().toISOString() });
      return { status: 'draft', draft: structuredClone(currentDraft), analysis: lastAnalysis, questions: [] };
    },

    preview({ seed = 1, rowsPerEntity = 4 } = {}) {
      if (!currentDraft) throw new Error('Generate a draft before previewing fictional data.');
      return generateFictionalPreviewData(currentDraft, { seed, rowsPerEntity });
    },

    async revise(followUpPrompt) {
      if (!currentDraft) throw new Error('Generate a draft before requesting follow-up revisions.');
      const goal = String(followUpPrompt ?? '').trim();
      if (!goal) throw new Error('Provide a follow-up change instruction.');
      const previous = structuredClone(currentDraft);
      const result = await proposeDraft(goal, previous);
      if (result.kind === 'unsupported') {
        return { status: 'unsupported', reason: result.reason, draft: structuredClone(currentDraft), diff: null };
      }
      currentDraft = result.definition;
      const diff = summarizeAppReview(previous, currentDraft, registry);
      history.push({ kind: 'revise', goal, totalChanges: diff.totalChanges, at: new Date().toISOString() });
      return { status: 'revised', draft: structuredClone(currentDraft), diff };
    },

    rehearse(workflowId, sampleInput = {}, eventName = 'created') {
      if (!currentDraft) throw new Error('Generate a draft before rehearsing rules.');
      const wf = findWorkflow(currentDraft, workflowId);
      if (!wf) throw new Error('Workflow "' + workflowId + '" was not found in the current draft.');
      return rehearseWorkflowRules(wf, eventName, sampleInput, currentDraft.entities ?? []);
    },

    async publish({ releaseDirectory, storage, strictPin = false } = {}) {
      if (!currentDraft) throw new Error('Generate a draft before publishing.');
      if (!releaseDirectory) throw new Error('A releaseDirectory is required to publish.');
      const tempDir = mkdtempSync(join(tmpdir(), 'sintheto-conv-pub-'));
      try {
        writeFileSync(join(tempDir, currentDraft.id + '.json'), JSON.stringify(currentDraft, null, 2) + '\n', 'utf8');
        await publishRelease({ drafts: tempDir, directory: releaseDirectory, registry, storage, strictPin });
        const live = await releaseDefinitions({ directory: releaseDirectory, registry, cache: false, strictPin })();
        publishedRelease = { releaseId: live.releaseId, appId: currentDraft.id, publishedAt: new Date().toISOString() };
        history.push({ kind: 'publish', releaseId: live.releaseId, appId: currentDraft.id, at: publishedRelease.publishedAt });
        return { ok: true, ...publishedRelease };
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    },

    disconnectModel() {
      modelFn = null;
      return { connected: false };
    }
  };
}
