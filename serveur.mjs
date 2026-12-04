import http from "node:http";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const lbc = require("leboncoin-api-search");

const search = lbc.search || lbc.default?.search || lbc;
const SORT_BY = lbc.SORT_BY || lbc.default?.SORT_BY || { TIME: "time" };
const SORT_ORDER = lbc.SORT_ORDER || lbc.default?.SORT_ORDER || { DESC: "desc" };

const PORT = process.env.PORT || 10000;
const WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL;

const RULES = [
  { label: "RTX 3070", keywords: "RTX 3070", minPrice: 120, maxPrice: 235 },
  { label: "RTX 3060 Ti", keywords: "RTX 3060 Ti", minPrice: 100, maxPrice: 195 },
  { label: "Ryzen 5 5600", keywords: "Ryzen 5 5600", minPrice: 40, maxPrice: 80 },
  { label: "i5-11600KF", keywords: "i5-11600KF", minPrice: 40, maxPrice: 95 },
];

const EXCLUDED_WORDS = [
  "hs", "panne", "pour pièces", "pour pieces", "code 43",
  "artefact", "artefacts", "boîte vide", "boite vide", "défectueux", "defectueux"
];

const seenIds = new Set();
let isScanning = false;
let lastStatus = { state: "idle", lastRun: null, newAdsSent: 0, trackedIds: 0, errors: [] };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const randDelay = (min, max) => sleep(Math.floor(Math.random() * (max - min + 1)) + min);

async function sendDiscord(rule, subject, price, url, location) {
  if (!WEBHOOK_URL) {
    console.log(`[NO-WEBHOOK] ${rule.label} | ${subject} | ${price}€ | ${url}`);
    return;
  }

  const quickMsg = `Bonjour, votre annonce "${subject}" est-elle toujours disponible ? Si oui, je suis preneur rapidement. Merci !`;

  const res = await fetch(WEBHOOK_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      embeds: [{
        title: `🎯 ${subject}`,
        url,
        color: 0x2ecc71,
        fields: [
          { name: "Recherche", value: rule.label, inline: true },
          { name: "Prix", value: `**${price} €**`, inline: true },
          { name: "Lieu", value: location || "Non précisé", inline: true },
          { name: "Message prêt à copier", value: `\`\`\`${quickMsg}\`\`\``, inline: false },
        ],
        timestamp: new Date().toISOString(),
      }],
    }),
  });

  if (!res.ok) {
    console.error(`Erreur webhook Discord (${res.status}): ${await res.text()}`);
  }
}

async function runScan() {
  if (isScanning) return { status: "already_running" };
  isScanning = true;
  let found = 0;
  const errors = [];

  try {
    for (const rule of RULES) {
      try {
        console.log(`Scan : ${rule.label} (max ${rule.maxPrice}€)...`);
        const res = await search({
          keywords: rule.keywords,
          price_min: rule.minPrice,
          price_max: rule.maxPrice,
          sort_by: SORT_BY.TIME,
          sort_order: SORT_ORDER.DESC,
          limit: 20,
        });

        for (const ad of res?.ads ?? []) {
          const id = String(ad.list_id ?? ad.id ?? "");
          if (!id || seenIds.has(id)) continue;

          seenIds.add(id);
          if (seenIds.size > 1500) {
            seenIds.delete(seenIds.values().next().value);
          }

          const subject = String(ad.subject ?? "");
          const body = String(ad.body ?? "");
          const price = Number(Array.isArray(ad.price) ? ad.price[0] : ad.price ?? 0);
          const url = ad.url ?? `https://www.leboncoin.fr/ad/${id}`;
          const location = ad.location?.city_label ?? ad.location?.department_name ?? "";

          if (price < rule.minPrice || price > rule.maxPrice) continue;
          const textLower = `${subject} ${body}`.toLowerCase();
          if (EXCLUDED_WORDS.some((w) => textLower.includes(w))) continue;

          await sendDiscord(rule, subject, price, url, location);
          found++;
          await randDelay(800, 1500);
        }
      } catch (err) {
        const msg = `${rule.label}: ${err?.message ?? String(err)}`;
        console.error(`[ERREUR] ${msg}`);
        errors.push(msg);
      }

      await randDelay(2500, 5000);
    }

    lastStatus = {
      state: "ok",
      lastRun: new Date().toISOString(),
      newAdsSent: found,
      trackedIds: seenIds.size,
      errors,
    };
    return lastStatus;
  } finally {
    isScanning = false;
  }
}

const server = http.createServer(async (req, res) => {
  res.writeHead(200, { "Content-Type": "application/json" });

  if (req.url === "/scan") {
    const result = await runScan();
    res.end(JSON.stringify(result, null, 2));
    return;
  }

  res.end(JSON.stringify({ alive: true, ...lastStatus }, null, 2));
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Serveur Render actif sur le port ${PORT}`);
});
