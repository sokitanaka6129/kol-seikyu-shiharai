export default async function handler(req, res) {
  // ===== 簡易認証: APP_TOKEN が設定されていれば合言葉を照合 =====
  const appToken = process.env.APP_TOKEN;
  if (appToken) {
    const sent = req.headers['x-app-token'] || '';
    if (sent !== appToken) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
  }

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_ANON_KEY;
  if (!url || !key) {
    return res.status(503).json({ error: 'Supabase not configured' });
  }
  const headers = { 'apikey': key, 'Authorization': `Bearer ${key}` };
  const BUCKET = 'seikyu-pdfs'; // このアプリ専用バケット（kol-anken-kanriには触れない）

  const cleanId = (s) => String(s || '').replace(/[^0-9a-zA-Z._-]/g, '');

  async function ensureBucket() {
    const r = await fetch(`${url}/storage/v1/bucket/${BUCKET}`, { headers });
    if (r.ok) return true;
    const c = await fetch(`${url}/storage/v1/bucket`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false })
    });
    return c.ok || c.status === 409;
  }

  try {
    if (req.method === 'POST') {
      const { id, pdf_base64, ids, expires } = req.body || {};
      // 一括署名モード: CSV出力用に複数IDの長期リンクをまとめて発行
      if (Array.isArray(ids)) {
        if (ids.length > 500) return res.status(400).json({ error: 'too many ids' });
        const paths = ids.map(x => `inv/${cleanId(x)}.pdf`);
        const exp = Math.min(Math.max(parseInt(expires) || 31536000, 60), 63072000); // 既定1年・最大2年
        const r = await fetch(`${url}/storage/v1/object/sign/${BUCKET}`, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ expiresIn: exp, paths })
        });
        if (!r.ok) return res.status(r.status).json({ error: (await r.text()).slice(0, 200) });
        const arr = await r.json();
        const urls = {};
        arr.forEach((o, i) => { if (o && o.signedURL) urls[String(ids[i])] = `${url}/storage/v1${o.signedURL}`; });
        return res.status(200).json({ urls });
      }
      const gid = cleanId(id);
      if (!gid || !pdf_base64) return res.status(400).json({ error: 'id and pdf_base64 required' });
      if (pdf_base64.length > 5500000) return res.status(413).json({ error: 'PDF too large (>4MB)' });
      await ensureBucket();
      const buf = Buffer.from(pdf_base64, 'base64');
      const up = await fetch(`${url}/storage/v1/object/${BUCKET}/inv/${gid}.pdf`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/pdf', 'x-upsert': 'true' },
        body: buf
      });
      if (!up.ok) {
        const err = await up.text();
        return res.status(up.status).json({ error: err.slice(0, 300) });
      }
      return res.status(200).json({ ok: true, bytes: buf.length });

    } else if (req.method === 'GET') {
      const gid = cleanId(req.query && req.query.id);
      if (!gid) return res.status(400).json({ error: 'id required' });
      const r = await fetch(`${url}/storage/v1/object/sign/${BUCKET}/inv/${gid}.pdf`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiresIn: 3600 })
      });
      if (!r.ok) return res.status(404).json({ error: 'not found' });
      const j = await r.json();
      if (!j.signedURL) return res.status(404).json({ error: 'not found' });
      return res.status(200).json({ url: `${url}/storage/v1${j.signedURL}` });

    } else {
      return res.status(405).json({ error: 'Method not allowed' });
    }
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
