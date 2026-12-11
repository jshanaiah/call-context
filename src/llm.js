import { chat } from '@forge/llm';

// Model used for drafting and for transcript analysis.
const MODEL = 'claude-haiku-5-5';

// Sends one prompt to the model and returns its reply as a plain string. The
// reply content may be a string or a list of content blocks, so it is
// normalised here and callers can rely on getting text back.
export async function askModel(prompt) {
  const response = await chat({
    model: MODEL,
    messages: [{ role: 'user', content: prompt }],
  });
  const content = response.choices[0].message.content;
  const text = Array.isArray(content)
    ? content
        .map((part) => (typeof part === 'string' ? part : part.text || ''))
        .join('')
    : content;
  return typeof text === 'string' ? text : '';
}
