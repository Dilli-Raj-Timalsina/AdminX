import type { CallToolResult } from "@modelcontextprotocol/server";

/** A tool's result, as JSON text and as structured content. */
export const success = (data: Record<string, unknown>): CallToolResult => {
  // A JSON round trip sends dates and other driver values the way the REST API does.
  const structuredContent: Record<string, unknown> = JSON.parse(JSON.stringify(data));
  return { content: [{ type: "text", text: JSON.stringify(structuredContent) }], structuredContent };
};

// A tool error, not a protocol error, so the model reads the message and can correct its input.
export const failure = (message: string): CallToolResult => ({
  content: [{ type: "text", text: message }],
  isError: true,
});
