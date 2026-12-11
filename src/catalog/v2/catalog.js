// 版本 v2 目录渲染：改为 DocumentFragment 逐步构建。
export function renderCatalog(root, items, formatMoney) {
  if (!root || !items || !items.length) return;
  const frag = document.createDocumentFragment();
  const thead = document.createElement('thead');
  thead.innerHTML = '<tr><th>编码</th><th>名称</th><th>规格</th><th>价格</th><th>类别</th></tr>';
  frag.appendChild(thead);
  const tbody = document.createElement('tbody');
  items.forEach(function (d) {
    const tr = document.createElement('tr');
    tr.innerHTML =
      '<td>' + d.code + '</td><td>' + d.name + '</td><td>' + d.spec +
      '</td><td>' + formatMoney(d.price) + '</td><td>' + d.tier + '</td>';
    tbody.appendChild(tr);
  });
  frag.appendChild(tbody);
  root.innerHTML = '';
  root.appendChild(frag);
}
