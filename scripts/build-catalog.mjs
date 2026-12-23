import fs from 'node:fs/promises';
import path from 'node:path';
import { XMLParser } from 'fast-xml-parser';

const XML_URL = 'https://meganotik.com/image/catalog/notebook/Laptops_Allbat.xml';
const OUTPUT_PATH = path.resolve('catalog.json');

function toArray(val) {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

function sanitizeUrl(raw) {
  if (!raw) return null;
  const cleaned = String(raw).trim().replace(/\s+/g, '');
  if (!cleaned) return null;
  try {
    const parsed = new URL(cleaned, XML_URL);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchXmlWithFallback(url) {
  const attempts = [
    {
      headers: {
        'Accept': 'application/xml, text/xml;q=0.9, */*;q=0.8'
      }
    },
    {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept': '*/*'
      }
    }
  ];

  let lastRes = null;
  for (const opts of attempts) {
    const res = await fetch(url, opts);
    lastRes = res;
    if (res.ok) return res;
    if (res.status !== 415 && res.status !== 403 && res.status !== 406) break;
  }

  const bodyPreview = (await lastRes.text()).slice(0, 200).replace(/\s+/g, ' ');
  throw new Error(`Не вдалося завантажити XML: HTTP ${lastRes.status} (${bodyPreview})`);
}

async function run() {
  const res = await fetchXmlWithFallback(XML_URL);

  const xmlText = await res.text();
  if (!xmlText.includes('<offer') && !xmlText.includes('<yml_catalog')) {
    throw new Error(`Отримано не XML: ${xmlText.slice(0, 200).replace(/\s+/g, ' ')}`);
  }
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    trimValues: true
  });

  const parsed = parser.parse(xmlText);
  const rawOffers =
    parsed?.yml_catalog?.shop?.offers?.offer ??
    parsed?.catalog?.offers?.offer ??
    parsed?.offers?.offer ??
    [];

  const offers = toArray(rawOffers);

  const items = offers.map((offer, index) => {
    const code = String(offer?.vendorCode ?? '').trim() || `CODE_${index + 1}`;
    const title = String(offer?.name ?? '').trim() || code;
    const vendor = String(offer?.vendor ?? '').trim();
    const priceRaw = String(offer?.price ?? '').trim();
    const price = Number(priceRaw.replace(/[^\d.]/g, '')) || 0;
    const currency = String(offer?.currencyId ?? 'UAH').trim();

    const seen = new Set();
    const photos = [];
    for (const pic of toArray(offer?.picture)) {
      const picUrl = typeof pic === 'string' ? pic : pic?.['#text'] ?? pic?.url ?? '';
      const clean = sanitizeUrl(picUrl);
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        photos.push(clean);
      }
    }

    return {
      offerId: String(offer?.['@_id'] ?? index + 1),
      code,
      title,
      vendor,
      price,
      currency,
      photos
    };
  });

  const payload = {
    updatedAt: new Date().toISOString(),
    totalItems: items.length,
    totalPhotos: items.reduce((sum, x) => sum + x.photos.length, 0),
    items
  };

  await fs.writeFile(OUTPUT_PATH, JSON.stringify(payload, null, 2), 'utf8');
  console.log(`Збережено ${items.length} позицій та ${payload.totalPhotos} фото у catalog.json`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
