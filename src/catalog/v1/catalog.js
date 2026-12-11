// 版本 v1 目录渲染：把示例药目绘制到公开公示页。
export function renderCatalog(root, items, formatMoney) {
  if (!root || !items || !items.length) return;
  const header = document.createElement('thead');
  header.innerHTML = '<tr><th>编码</th><th>名称</th><th>规格</th><th>价格</th><th>类别</th></tr>';
  const body = document.createElement('tbody');
  const rows = [];
  for (let i = 0; i < items.length; i++) {
    const d = items[i];
    rows.push(
      '<tr><td>' + d.code + '</td><td>' + d.name + '</td><td>' + d.spec +
      '</td><td>' + formatMoney(d.price) + '</td><td>' + d.tier + '</td></tr>'
    );
  }
  body.innerHTML = rows.join('');
  root.innerHTML = '';
  root.appendChild(header);
  root.appendChild(body);
}
