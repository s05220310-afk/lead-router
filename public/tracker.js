/* Add to every page of a landing site:
   <script src="https://YOUR-ROUTER/tracker.js" data-page="cystinorm-it"></script>
   Then call LeadRouter.send({name, phone}) from the order form.
   For direct links (no Everflow redirect) also add data-ef-domain="your.tracking.domain". */
(function () {
  var me = document.currentScript, page = me.dataset.page, api = new URL(me.src).origin;
  var KEYS = ['transaction_id', 'affid', 'oid', 'sub1', 'sub2', 'sub3', 'sub4', 'sub5', 'source_id', 'fbclid', 'gclid', 'gbraid', 'wbraid', 'ttclid'];
  var STORE = 'lr:' + page, data = {};
  function save() { try { localStorage.setItem(STORE, JSON.stringify({ t: Date.now(), d: data })); } catch (e) {} }
  try { var old = JSON.parse(localStorage.getItem(STORE)); if (old && Date.now() - old.t < 30 * 864e5) data = old.d || {}; } catch (e) {}
  var q = new URLSearchParams(location.search), fresh = {};
  KEYS.forEach(function (k) { var v = q.get(k); if (v) fresh[k] = v; });
  var tid = q.get('_ef_transaction_id') || q.get('transaction_id');
  if (tid) fresh.transaction_id = tid;
  // A new affiliate click replaces the old one completely, so credit never mixes.
  if (fresh.transaction_id || fresh.affid) data = fresh; else for (var k in fresh) data[k] = fresh[k];
  save();

  var ef = Promise.resolve();
  if (!tid && fresh.affid && fresh.oid && me.dataset.efDomain) {
    ef = new Promise(function (done) {
      var s = document.createElement('script');
      s.src = 'https://' + me.dataset.efDomain + '/scripts/main.js';
      s.onerror = done;
      s.onload = function () {
        try {
          var o = { offer_id: fresh.oid, affiliate_id: fresh.affid, source_id: fresh.source_id };
          ['sub1', 'sub2', 'sub3', 'sub4', 'sub5'].forEach(function (k) { o[k] = fresh[k]; });
          window.EF.click(o).then(function (id) { if (id) { data.transaction_id = id; save(); } done(); }, done);
        } catch (e) { done(); }
      };
      document.head.appendChild(s);
    });
  }

  window.LeadRouter = {
    tracking: function () { return data; },
    send: function (lead) {
      // wait briefly for Everflow, but never hold the order up for more than 2.5s
      return Promise.race([ef, new Promise(function (r) { setTimeout(r, 2500); })]).then(function () {
        return fetch(api + '/lead', { method: 'POST', headers: { 'Content-Type': 'text/plain' },
          body: JSON.stringify({ page: page, name: lead.name, phone: lead.phone, tracking: data }) });
      }).then(function (r) { return r.json(); }).then(function (j) { if (!j.ok) throw new Error(j.error); return j; });
    }
  };
})();
