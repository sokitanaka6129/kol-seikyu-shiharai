export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // ===== 簡易認証: APP_TOKEN が設定されていれば合言葉を照合 =====
  const appToken = process.env.APP_TOKEN;
  if (appToken) {
    const sent = req.headers['x-app-token'] || '';
    if (sent !== appToken) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'API key not configured' });
  }

  try {
    const { pdf_base64 } = req.body;
    if (!pdf_base64) {
      return res.status(400).json({ error: 'No PDF data' });
    }

    const prompt = `この請求書PDFから以下をJSON形式のみで返してください。JSON以外は不要。
重要: "name"（取引先名）は請求書の発行元（差出人・支払先）の名前です。宛先である「KOL株式会社」「株式会社KOL」は宛名なので絶対にnameに入れないこと。
{"name":"取引先名","date":"YYYY/MM/DD","invNum":"請求書番号","subject":"件名","subtotal":税抜金額数値(報酬本体のみ。実費・交通費は含めない),"tax_amount":請求書に記載された消費税額の数値orNull,"total_amount":請求書に記載された最終請求額（源泉控除後の支払額）の数値orNull,"tax_rate":税率数値,"withholding":源泉税数値orNull,"expenses":実費合計数値orNull(交通費・宿泊費・立替金など報酬以外の行は必ずここに合算しsubtotalには含めない),"expenses_taxed":実費が消費税の課税対象に含まれているかbool,"deadline":"支払期限YYYY/MM/DDorEmpty","payBy":"入金希望日YYYY/MM/DDorEmpty","tNum":"適格番号orEmpty","bank":"銀行","branch":"支店","acType":"口座種別","acNum":"口座番号","acName":"口座名義","is_corp":法人かbool,"notes":"特記事項"}`;

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 1500,
        messages: [{
          role: 'user',
          content: [
            {
              type: 'document',
              source: { type: 'base64', media_type: 'application/pdf', data: pdf_base64 }
            },
            { type: 'text', text: prompt }
          ]
        }]
      })
    });

    if (!response.ok) {
      const err = await response.text();
      console.error('Anthropic API error', response.status, err.slice(0, 500));
      return res.status(response.status).json({ error: err });
    }

    const data = await response.json();
    const text = data.content.map(c => c.text || '').join('');
    const clean = text.replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(clean);

    return res.status(200).json(parsed);
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
