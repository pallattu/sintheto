export async function validateDraftOnServer({ validatePath, definition, fetchImpl = fetch }) {
  const response = await fetchImpl(validatePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ definition })
  });
  const data = await response.json();
  return { ok: Boolean(response.ok && data?.ok), status: response.status, data };
}

export async function saveDraftToServer({ savePath, definition, revision, fetchImpl = fetch }) {
  const response = await fetchImpl(savePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ definition, revision })
  });
  const data = await response.json();
  return { ok: Boolean(response.ok && data?.ok), status: response.status, data };
}

export async function compareDraftOnServer({ comparePath, definition, baseline = 'saved', fetchImpl = fetch }) {
  const response = await fetchImpl(comparePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ definition, baseline })
  });
  const data = await response.json();
  return { ok: Boolean(response.ok && data?.ok), status: response.status, data };
}

export async function fetchBuilderHistory({ historyPath, fetchImpl = fetch }) {
  const response = await fetchImpl(historyPath, { method: 'GET' });
  const data = await response.json();
  return { ok: Boolean(response.ok && data?.ok), status: response.status, data };
}

export async function saveBuilderCheckpoint({ checkpointPath, definition, revision, name, label, asNewDraft = false, fetchImpl = fetch }) {
  const response = await fetchImpl(checkpointPath, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ definition, revision, name, label, asNewDraft })
  });
  const data = await response.json();
  return { ok: Boolean(response.ok && data?.ok), status: response.status, data };
}

export async function openBuilderDraft({ openDraftPath, draftId, revision, fetchImpl = fetch }) {
  const response = await fetchImpl(openDraftPath, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ draftId, revision })
  });
  const data = await response.json();
  return { ok: Boolean(response.ok && data?.ok), status: response.status, data };
}

export async function restoreBuilderRevision({ restoreRevisionPath, targetRevision, revision, fetchImpl = fetch }) {
  const response = await fetchImpl(restoreRevisionPath, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ targetRevision, revision })
  });
  const data = await response.json();
  return { ok: Boolean(response.ok && data?.ok), status: response.status, data };
}

export async function fetchBuilderReleaseStatus({ releasePath, fetchImpl = fetch }) {
  const response = await fetchImpl(releasePath, { method: 'GET' });
  const data = await response.json();
  return { ok: Boolean(response.ok && data?.ok), status: response.status, data };
}

export async function runBuilderReleaseAction({ releasePath, action, definition, reviewId, releaseId, fetchImpl = fetch }) {
  const response = await fetchImpl(releasePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, definition, reviewId, releaseId })
  });
  const data = await response.json();
  return { ok: Boolean(response.ok && data?.ok), status: response.status, data };
}

export async function copyBlueprintJson(definition, clipboard = navigator?.clipboard) {
  const json = JSON.stringify(definition, null, 2);
  await clipboard.writeText(json);
  return json;
}

export function downloadBlueprintJson(definition) {
  const json = JSON.stringify(definition, null, 2) + '\n';
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = (definition.id || 'sintheto-app') + '.json';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  return link.download;
}

export async function readImportedBlueprintFile(file) {
  const parsed = JSON.parse(await file.text());
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Imported file must contain a JSON object.');
  }
  return parsed;
}
