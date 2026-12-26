



const [url, token] = process.argv.slice(2);
const sdk = `${process.env.MCP_TS_SDK}/dist/esm`;
const { Client } = await import(`${sdk}/client/index.js`);
const { StreamableHTTPClientTransport } = await import(`${sdk}/client/streamableHttp.js`);

const transport = new StreamableHTTPClientTransport(new URL(url), {
  requestInit: { headers: { Authorization: `Bearer ${token}` } },
});
const client = new Client({ name: "shuzi-conformance", version: "1" });
const out = { calls: {} };
await client.connect(transport);
out.server = client.getServerVersion();
out.protocol = transport.protocolVersion ?? null;
out.instructions = client.getInstructions() ?? null;
const listed = await client.listTools();
out.tools = listed.tools.map((t) => ({ name: t.name, title: t.title, outputSchema: !!t.outputSchema }));
for (const [label, name, args] of [
  ["ok", "office_commands", { format: "xlsx", search: "排序" }],
  ["bad_format", "office_commands", { format: "doc" }],
  ["bad_app", "office_skill", { app: "nope" }],
]) {
  try {
    const r = await client.callTool({ name, arguments: args });
    out.calls[label] = {
      isError: !!r.isError,
      structured: r.structuredContent ?? null,
      texts: r.content.map((c) => c.text),
    };
  } catch (error) {
    out.calls[label] = { threw: `${error.code ?? ""} ${error.message}` };
  }
}
await client.close();
console.log(JSON.stringify(out));
