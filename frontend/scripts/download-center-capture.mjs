




export async function captureDownloadUploads(target) {
  const waiters = [];
  let count = 0;
  await target.route("**/api/v1/downloads/files", async (route) => {
    const request = route.request();
    const boundary = (request.headers()["content-type"] ?? "").split("boundary=")[1];
    const parts = (request.postDataBuffer() ?? Buffer.alloc(0))
      .toString("utf8")
      .split(`--${boundary}`);
    const field = (name) => {
      const part = parts.find((p) => p.includes(`name="${name}"`));
      return part === undefined
        ? ""
        : part.slice(part.indexOf("\r\n\r\n") + 4, part.lastIndexOf("\r\n"));
    };

    const binary = (request.postDataBuffer() ?? Buffer.alloc(0)).toString("latin1");
    const filePart = binary.split(`--${boundary}`).find((p) => p.includes('name="file"')) ?? "";
    const bytes = Buffer.from(
      filePart.slice(filePart.indexOf("\r\n\r\n") + 4, filePart.lastIndexOf("\r\n")),
      "latin1",
    );
    const upload = { title: field("title"), text: field("file"), bytes };
    count += 1;
    waiters.shift()?.(upload);
    await route.fulfill({
      status: 202,
      json: {
        id: `smoke-${count}`,
        kind: "client_file",
        title: upload.title,
        format: "bin",
        status: "pending",
        created_at: new Date().toISOString(),
        cancellable: true,
      },
    });
  });
  return () => new Promise((resolve) => waiters.push(resolve));
}
