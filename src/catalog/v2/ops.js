// 受权运维台前端壳（由受权运维服务分发，公开站同源不提供；首访不加载）。
// 该壳不含任何映射指引；真实反解在服务端私有映射库完成。
(function () {
  function apiBase() {
    if (typeof window !== 'undefined' && window.__OPS_API__) return window.__OPS_API__;
    // 若直接由运维服务同源提供，则用当前 origin。
    if (typeof location !== 'undefined' && location.port === '7172') return '';
    return 'http://localhost:7172';
  }

  function optionList() {
    return '<option value="v1">v1</option><option value="v2">v2</option>';
  }

  function mount() {
    var root = document.getElementById('ops-console');
    if (!root) return;
    root.innerHTML =
      '<div class="ops-box">' +
      '<div class="ops-row"><label>版本 <select id="ops-build">' + optionList() + '</select></label>' +
      '<label>构建号 <input id="ops-buildno" placeholder="如 B20261210-003"></label></div>' +
      '<div class="ops-row"><label>产物身份 <input id="ops-artifact" size="46" placeholder="artifactId(sha256)"></label></div>' +
      '<div class="ops-row"><label>运维令牌 <input id="ops-token" size="46" placeholder="Bearer token" type="password"></label></div>' +
      '<textarea id="ops-stack" rows="6" placeholder="粘贴线上堆栈"></textarea>' +
      '<div class="ops-row"><button id="ops-run">反解</button><span id="ops-status"></span></div>' +
      '<pre id="ops-out"></pre>' +
      '</div>';
    document.getElementById('ops-run').addEventListener('click', function () {
      var status = document.getElementById('ops-status');
      var token = (document.getElementById('ops-token').value || window.OPS_TOKEN || '').trim();
      var payload = {
        version: document.getElementById('ops-build').value,
        buildNo: document.getElementById('ops-buildno').value.trim() || undefined,
        artifactId: document.getElementById('ops-artifact').value.trim(),
        stack: document.getElementById('ops-stack').value
      };
      status.textContent = '反解中…';
      fetch(apiBase() + '/api/ops/resolve', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'authorization': 'Bearer ' + token
        },
        body: JSON.stringify(payload)
      })
        .then(function (r) { return r.json().then(function (d) { return { status: r.status, data: d }; }); })
        .then(function (r) {
          var d = r.data;
          if (d.verified) {
            status.textContent = '已核 · ' + (d.primary ? d.primary.source + ':' + d.primary.line : '无源位') + ' · ' + d.frameCount + ' 帧';
          } else {
            status.textContent = '未核（' + (d.reason || d.message || '身份不符') + '）';
          }
          document.getElementById('ops-out').textContent = JSON.stringify(d, null, 2);
        })
        .catch(function (e) { status.textContent = '请求失败：' + e.message; });
    });
  }

  var VERSION = 'v2';
  var api = { mount: mount, version: VERSION };
  if (typeof window !== 'undefined') {
    window.MedOpsV2 = api;
  }
})();
