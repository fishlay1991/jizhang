const parts = Array.from({ length: 7 }, (_, index) =>
  `/jizhang/parts/app-${String(index + 1).padStart(2, "0")}.txt?v=2`,
);

try {
  const responses = await Promise.all(parts.map((url) => fetch(url)));
  if (responses.some((response) => !response.ok)) throw new Error("资源加载失败");
  const source = (await Promise.all(responses.map((response) => response.text()))).join("");
  const moduleUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  await import(moduleUrl);
  URL.revokeObjectURL(moduleUrl);
} catch (error) {
  document.getElementById("root").innerHTML = '<p style="padding:24px;font-family:sans-serif">页面没有加载完整，请刷新后重试。</p>';
  console.error(error);
}
