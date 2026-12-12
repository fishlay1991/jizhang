const parts = Array.from({ length: 7 }, (_, index) =>
  `/jizhang/parts/app-${String(index + 1).padStart(2, "0")}.js.part?v=5`,
);

const source = (await Promise.all(parts.map((url) => fetch(url).then((response) => {
  if (!response.ok) throw new Error(`加载失败：${response.status}`);
  return response.text();
})))).join("");

const moduleUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
await import(moduleUrl);
URL.revokeObjectURL(moduleUrl);
