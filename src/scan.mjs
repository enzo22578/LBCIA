import fs from "node:fs";
import { search, SORT_BY, SORT_ORDER } from "leboncoin-api-search";

const WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL;
const CONFIG_FILE = "./config.json";
const SEEN_FILE = "./seen_ads.json";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const randomDelay = (minMs, maxMs) =>
  sleep(Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs);

const config = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
const seen = new Set(
  fs.existsSync(SEEN_FILE) ? JSON.parse(fs.readFileSync(SEEN_FILE, "utf8")) : []
);

function isBlacklisted(text, blacklist) {
  const normalized = text.toLowerCase();
  return blacklist.some((word) => normalized.includes(word.toLowerCase()));
}

async function notifyDiscord(rule, ad, price, url, location) {
  if (!WEBHOOK_URL) {
    console.log(`[DRY-RUN] ${rule.label} | ${ad.subject} | ${price}€ | ${url}`);
    return;
  }

  const quickReply = `Bonjour, votre annonce "${ad.subject}" est-elle toujours disponible ? Si oui, je peux vous la prendre rapidement. Merci !`;

  const payload = {
    embeds: [
      {
        title: `🎯 ${ad.subject}`,
        url,
        color: 0x2ecc71,
        fields: [
          { name: "Recherche", value: rule.label, inline: true },
          { name: "Prix", value: `**${price} €**`, inline: true },
          { name: "Lieu", value: location || "Non précisé", inline: true },
          {
            name: "Message prêt à copier",
            value: `\`\`\`${quickReply}\`\`\``,
            inline: false,
          },
        ],
        timestamp: new Date().toISOString(),
      },
    ],
  };

  const res = await fetch(WEBHOOK_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    console.error(`Échec webhook Discord (${res.status}): ${await res.text()}`);
  }
}

async function run() {
  let newCount = 0;

  for (const rule of config.rules) {
    try {
      console.log(`Scan en cours : ${rule.label} (max ${rule.maxPrice}€)...`);
      const res = await search({
        keywords: rule.keywords,
        price_min: rule.minPrice ?? 10,
        price_max: rule.maxPrice,
        sort_by: SORT_BY.TIME,
        sort_order: SORT_ORDER.DESC,
        limit: 25,
      });

      const ads = res?.ads ?? [];
      for (const ad of ads) {
        const id = String(ad.list_id ?? ad.id ?? "");
        if (!id || seen.has(id)) continue;

        seen.add(id);
        const subject = String(ad.subject ?? "");
        const body = String(ad.body ?? "");
        const price = Number(Array.isArray(ad.price) ? ad.price[0] : ad.price ?? 0);
        const url = ad.url ?? `https://www.leboncoin.fr/ad/${id}`;
        const location = ad.location?.city_label ?? ad.location?.department_name ?? "";

        if (price < (rule.minPrice ?? 10) || price > rule.maxPrice) continue;
        if (isBlacklisted(`${subject} ${body}`, config.excludedWords)) {
          console.log(`[IGNORÉ - MOT-CLÉ] ${subject} (${price}€)`);
          continue;
        }

        await notifyDiscord(rule, ad, price, url, location);
        newCount++;
        await randomDelay(800, 1500);
      }
    } catch (err) {
      console.error(`[ERREUR] Règle "${rule.label}" :`, err?.message ?? err);
    }

    await randomDelay(2500, 5000);
  }

  const trimmedSeen = [...seen].slice(-2000);
  fs.writeFileSync(SEEN_FILE, JSON.stringify(trimmedSeen, null, 2));
  console.log(`Terminé. ${newCount} nouvelle(s) annonce(s) envoyée(s).`);
}

run();
