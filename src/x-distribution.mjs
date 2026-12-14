import { formatCardContent, formatEmailDigest, formatReplayShareText, formatSocialPost, publicReplayUrl } from './content-formatting.mjs';

export function createXPostPreview(replay, card, { baseUrl, imageFormat = 'landscape' } = {}) {
  const content = formatCardContent(replay, card, { baseUrl });
  return {
    text: formatSocialPost(replay, card, { baseUrl }),
    link: content.link,
    imageUrl: `${new URL(content.link).origin}/api/replay/${encodeURIComponent(replay.replayId)}/card/${encodeURIComponent(card.cardId)}/image?format=${encodeURIComponent(imageFormat)}`,
    source: 'validated replay snapshot',
  };
}

export function createXReplayPreview(replay, { baseUrl, limit = 5 } = {}) {
  const digest = formatReplayShareText(replay, { baseUrl, limit });
  const digestCards = formatDigestCards(replay, { baseUrl, limit });
  return {
    text: digest,
    link: publicReplayUrl(replay, baseUrl),
    posts: digestCards.map((card) => createXPostPreview(replay, card, { baseUrl })),
    source: 'validated replay snapshot',
  };
}

function formatDigestCards(replay, { baseUrl, limit }) {
  const digest = formatEmailDigest(replay, { baseUrl, limit });
  return digest.highlights.map((item) => replay.cards.find((card) => card.cardId === item.cardId)).filter(Boolean);
}

export async function publishXPost(config, post) {
  if (!config?.xPublishEnabled || !config?.xApiAccessToken) throw new Error('X publishing is disabled until X_API_ACCESS_TOKEN and X_PUBLISH_ENABLED=true are configured.');
  const response = await fetch('https://api.x.com/2/tweets', {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.xApiAccessToken}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ text: post.text }),
  });
  if (!response.ok) throw new Error('X rejected the post.');
  const payload = await response.json().catch(() => ({}));
  return { id: payload.data?.id || null, provider: 'x' };
}
