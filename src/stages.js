const MIN_STAGES = 3;
const MAX_STAGES = 8;

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Normalises one stage. Accepts "Label (sub label)" strings or
 * { label, sub, message } objects. Nothing is invented: a sub label only
 * appears when the caller gives one, and the status message defaults to
 * the stage label.
 */
function normalizeStage(stage, idx, total) {
  let label = '';
  let sub = '';
  let message = '';

  if (stage && typeof stage === 'object') {
    label = String(stage.label || '').trim();
    sub = String(stage.sub || '').trim();
    message = String(stage.message || '').trim();
  } else {
    const text = String(stage || '').trim();
    const match = text.match(/^(.*?)\s*\((.*)\)\s*$/);
    label = match ? match[1].trim() : text;
    sub = match ? match[2].trim() : '';
  }

  if (!label) label = `Step ${idx + 1}`;
  return {
    label,
    sub,
    message: message || `Step ${idx + 1} of ${total}: ${label}`
  };
}

module.exports = { MIN_STAGES, MAX_STAGES, escapeHtml, normalizeStage };
