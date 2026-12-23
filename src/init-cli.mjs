import { lstat, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { splitBlueprint } from './blueprint-files.mjs';
import { validate } from './definition.mjs';
import { loadStarterBlueprint, loadStarterCatalog } from './starter-templates.mjs';
import { id as validateId, text as validateText } from './validation.mjs';

const skillSourceUrl = new URL('../skills/sintheto-author/SKILL.md', import.meta.url);
const validAiModes = ['skill', 'mcp', 'all', 'none'];

async function exists(targetPath) {
  return stat(targetPath).then(() => true, () => false);
}

async function ensureRealDirectory(targetDir) {
  const existing = await lstat(targetDir).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (existing) {
    if (existing.isSymbolicLink() || !existing.isDirectory()) {
      throw new Error('Target directory cannot be a symbolic link or file: ' + targetDir);
    }
    return;
  }
  await mkdir(targetDir, { recursive: true });
}

async function writeIfAllowed(targetDir, filePath, content, { overwrite, created, skipped }) {
  const rel = relative(targetDir, filePath);
  const existing = await lstat(filePath).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (existing) {
    if (existing.isSymbolicLink() || !existing.isFile()) {
      throw new Error('Refusing to overwrite non-regular file or symbolic link: ' + rel);
    }
    if (!overwrite) {
      skipped.push(rel);
      return;
    }
  } else {
    await mkdir(dirname(filePath), { recursive: true });
  }
  await writeFile(filePath, content, 'utf8');
  created.push(rel);
}

function buildAgentsMarkdown() {
  return `# AGENTS.md

## Authoring Sintheto apps

- Keep applications declarative JSON blueprints in \`apps/\`. Do not generate per-app JavaScript, HTML, or CSS.
- Never add \`"$schema"\` inside an app blueprint JSON file. Editor validation is configured in \`.vscode/settings.json\`.
- Follow \`.agents/skills/sintheto-author/SKILL.md\` when creating or editing blueprints.
- Always use the same optional pack flags across \`catalog\`, \`validate\`, \`diff\`, \`rehearse\`, and \`serve\`.

## Common commands

- Inspect capabilities: \`npx sintheto catalog --compact\`
- List starters: \`npx sintheto starters list --json\`
- Validate blueprints: \`npx sintheto validate ./apps --json\`
- Check compatibility: \`npx sintheto diff <before.json> <after.json> --json\`
- Preview a blueprint: \`npx sintheto preview ./apps/<app-id>.json\`
- Serve locally: \`npx sintheto serve ./apps\`
`;
}

async function buildBlueprint(values, registry) {
  const appId = values.id;
  const appTitle = values.title;
  if (appId !== undefined) validateId(appId, '--id');
  if (appTitle !== undefined) validateText(appTitle, '--title');

  let definition;
  if (values.starter !== undefined) {
    const starter = await loadStarterBlueprint(values.starter);
    if (!starter) {
      const available = (await loadStarterCatalog(registry)).map(item => item.id).join(', ');
      throw new Error('Unknown starter ID: ' + values.starter + '. Available: ' + available);
    }
    definition = structuredClone(starter);
    if (appId !== undefined) definition.id = appId;
    if (appTitle !== undefined) definition.title = appTitle;
  } else {
    definition = {
      version: 1,
      id: appId ?? 'hello',
      title: appTitle ?? 'Hello Sintheto',
      blocks: [
        {
          type: 'text',
          heading: 'Welcome',
          body: 'Edit this JSON blueprint or ask your local AI to add pages, entities, and workflows.'
        }
      ]
    };
  }
  return validate(definition, registry);
}

async function buildMcpConfigs(targetDir) {
  const localCli = join(targetDir, 'node_modules', '@pallattu', 'sintheto', 'src', 'cli.mjs');
  const hasLocalInstall = await exists(localCli);
  const command = hasLocalInstall ? 'node' : 'npx';
  const baseArgs = hasLocalInstall
    ? ['./node_modules/@pallattu/sintheto/src/cli.mjs', 'mcp', '--apps-dir']
    : ['-y', '@pallattu/sintheto', 'mcp', '--apps-dir'];
  return {
    mcpJson: JSON.stringify({
      mcpServers: {
        sintheto: {
          type: 'stdio',
          command,
          args: [...baseArgs, './apps']
        }
      }
    }, null, 2) + '\n',
    vscodeMcpJson: JSON.stringify({
      servers: {
        sintheto: {
          type: 'stdio',
          command,
          args: [...baseArgs, '${workspaceFolder}/apps']
        }
      }
    }, null, 2) + '\n'
  };
}

export async function runInitCommand(positionals, values, usage, registry) {
  if (positionals.length > 2) throw new Error(usage);
  const ai = values.ai ?? 'all';
  if (!validAiModes.includes(ai)) {
    throw new Error('--ai must be one of: ' + validAiModes.join(', ') + '.');
  }
  const targetDir = resolve(positionals[1] ?? '.');
  await ensureRealDirectory(targetDir);

  const overwrite = Boolean(values.overwrite);
  const modular = Boolean(values.modular);
  const created = [];
  const skipped = [];

  const definition = await buildBlueprint(values, registry);
  await ensureRealDirectory(join(targetDir, 'apps'));

  if (modular) {
    const appDir = join(targetDir, 'apps', definition.id);
    const existingApp = await lstat(join(appDir, 'app.json')).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (existingApp && !overwrite) {
      skipped.push(relative(targetDir, join(appDir, 'app.json')));
    } else {
      const split = await splitBlueprint(definition, appDir, { registry, overwrite });
      for (const file of split.files) created.push(relative(targetDir, join(split.directory, file)));
    }
  } else {
    await writeIfAllowed(
      targetDir,
      join(targetDir, 'apps', definition.id + '.json'),
      JSON.stringify(definition, null, 2) + '\n',
      { overwrite, created, skipped }
    );
  }

  const schemaUrl = await exists(join(targetDir, 'docs', 'app-v1.schema.json'))
    ? './docs/app-v1.schema.json'
    : './node_modules/@pallattu/sintheto/docs/app-v1.schema.json';
  const vscodeSettings = JSON.stringify({
    'json.schemas': [
      {
        fileMatch: ['/apps/*.json', '/apps/*/app.json'],
        url: schemaUrl
      }
    ]
  }, null, 2) + '\n';
  await writeIfAllowed(targetDir, join(targetDir, '.vscode', 'settings.json'), vscodeSettings, { overwrite, created, skipped });

  if (ai === 'skill' || ai === 'all') {
    const skillContent = await readFile(skillSourceUrl, 'utf8');
    await writeIfAllowed(
      targetDir,
      join(targetDir, '.agents', 'skills', 'sintheto-author', 'SKILL.md'),
      skillContent,
      { overwrite, created, skipped }
    );
    await writeIfAllowed(targetDir, join(targetDir, 'AGENTS.md'), buildAgentsMarkdown(), { overwrite, created, skipped });
  }

  if (ai === 'mcp' || ai === 'all') {
    const { mcpJson, vscodeMcpJson } = await buildMcpConfigs(targetDir);
    await writeIfAllowed(targetDir, join(targetDir, '.mcp.json'), mcpJson, { overwrite, created, skipped });
    await writeIfAllowed(targetDir, join(targetDir, '.vscode', 'mcp.json'), vscodeMcpJson, { overwrite, created, skipped });
  }

  const summary = { directory: targetDir, appId: definition.id, ai, created, skipped };
  if (values.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }
  console.log('Initialized Sintheto workspace in ' + targetDir);
  if (created.length) console.log('Created: ' + created.join(', '));
  if (skipped.length) console.log('Skipped (exists): ' + skipped.join(', '));
  console.log('Next steps:');
  console.log('  npx sintheto validate ./apps --json');
  console.log('  npx sintheto serve ./apps');
}
