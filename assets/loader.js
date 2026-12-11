const partUrls = Array.from(
  { length: 7 },
  (_, index) => `/jizhang/parts/app-${String(index + 1).padStart(2, "0")}.txt`,
);

const parts = await Promise.all(
  partUrls.map(async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`无法加载网站资源：${url}`);
    return response.text();
  }),
);

const moduleUrl = URL.createObjectURL(
  new Blob([parts.join("")], { type: "text/javascript" }),
);

try {
  await import(moduleUrl);
} finally {
  URL.revokeObjectURL(moduleUrl);
}
