// Tests set globalThis.__llm = async (prompt) => string to script the model.
export const chat = async ({ messages }) => {
  if (!globalThis.__llm) throw new Error('LLM disabled in tests');
  const content = await globalThis.__llm(messages[0].content);
  return { choices: [{ message: { content } }] };
};
