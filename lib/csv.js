'use strict';

// Flexible RFC-4180 CSV parser & Google Sheets export URL converter.

const HEADER_KEYWORDS = new Set([
  'id',
  '#',
  'n°',
  'num',
  'numero',
  'numéro',
  'question',
  'dilemme',
  'dilemmes',
  'contexte',
  'prompt',
  'titre',
  'intitule',
  'intitulé',
  'option',
  'option a',
  'option b',
  'optiona',
  'optionb',
  'option 1',
  'option 2',
  'choix',
  'choix a',
  'choix b',
  'choix 1',
  'choix 2',
  'reponse',
  'réponse',
  'reponse a',
  'reponse b',
  'réponse a',
  'réponse b',
  'reponse 1',
  'reponse 2',
  'réponse 1',
  'réponse 2',
  'a',
  'b',
  '1',
  '2',
  'tu preferes',
  'tu préfères',
  'horodateur',
  'timestamp',
  'date',
]);

function stripBom(text) {
  if (typeof text !== 'string') return '';
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function detectDelimiter(text) {
  const candidates = [',', ';', '\t'];
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes) {
      if (ch === '\n' || ch === '\r') {
        if (counts[','] + counts[';'] + counts['\t'] > 0) break;
      } else if (Object.prototype.hasOwnProperty.call(counts, ch)) {
        counts[ch]++;
      }
    }
  }

  let best = ',';
  let bestCount = -1;
  for (const d of candidates) {
    if (counts[d] > bestCount) {
      bestCount = counts[d];
      best = d;
    }
  }
  return best;
}

function parseCsvRows(rawText, delimiter) {
  const text = stripBom(rawText);
  const sep = delimiter || detectDelimiter(text);
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === sep) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    rows.push(row);
  }

  return rows.filter((r) => r.some((c) => c !== ''));
}

function looksLikeHeader(row) {
  if (!row || row.length < 2) return false;
  let hits = 0;
  let nonEmpty = 0;
  for (const raw of row) {
    const norm = raw
      .toLowerCase()
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!norm) continue;
    nonEmpty++;
    if (
      HEADER_KEYWORDS.has(norm) ||
      /^(option|choix|réponse|reponse)\s*[ab12]$/i.test(norm) ||
      /^(question|dilemme|contexte|prompt)/i.test(norm)
    ) {
      hits++;
    }
  }
  return nonEmpty >= 2 && hits >= 2;
}

function parseDilemmasCsv(rawText) {
  const rows = parseCsvRows(rawText);
  if (rows.length === 0) {
    throw new Error('Le fichier CSV est vide.');
  }

  let startIdx = 0;
  if (looksLikeHeader(rows[0])) {
    startIdx = 1;
  }

  const dilemmas = [];
  for (let i = startIdx; i < rows.length; i++) {
    let cols = rows[i].slice();
    // Trim trailing empty cells caused by extra spreadsheet columns.
    while (cols.length > 0 && cols[cols.length - 1] === '') {
      cols.pop();
    }
    if (cols.length < 2) continue;

    // If 4+ columns and first column is purely numeric (ID) or a Google Forms timestamp, skip it.
    if (
      cols.length >= 4 &&
      (/^\d+$/.test(cols[0]) || /^\d{1,4}[/-]\d{1,2}[/-]\d{1,4}/.test(cols[0]))
    ) {
      cols = cols.slice(1);
    }

    let prompt = 'Tu préfères…';
    let optionA = '';
    let optionB = '';

    if (cols.length >= 3) {
      prompt = cols[0] || 'Tu préfères…';
      optionA = cols[1];
      optionB = cols[2];
    } else {
      optionA = cols[0];
      optionB = cols[1];
    }

    if (!optionA || !optionB) continue;

    dilemmas.push({
      id: dilemmas.length + 1,
      prompt: prompt.trim(),
      optionA: optionA.trim(),
      optionB: optionB.trim(),
    });
  }

  if (dilemmas.length === 0) {
    throw new Error(
      'Aucun dilemme valide trouvé. Utilisez 2 colonnes (Option A | Option B) ou 3 colonnes (Question | Option A | Option B).'
    );
  }

  return dilemmas;
}

function googleSheetToCsvUrl(inputUrl) {
  const trimmed = String(inputUrl || '').trim();
  if (!trimmed) {
    throw new Error('Veuillez saisir une URL Google Sheets.');
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('URL invalide. Vérifiez le lien copié depuis Google Sheets.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Seuls les liens http:// ou https:// sont acceptés.');
  }

  const full = parsed.toString();
  const isSheet = parsed.hostname.endsWith('docs.google.com') && /\/spreadsheets\/d\//.test(parsed.pathname);

  if (isSheet) {
    if (parsed.searchParams.get('output') === 'csv' || parsed.searchParams.get('format') === 'csv') {
      return full;
    }
    const pubMatch = parsed.pathname.match(/\/spreadsheets\/d\/e\/([a-zA-Z0-9-_]+)/);
    if (pubMatch) {
      let gid = parsed.searchParams.get('gid');
      if (!gid && parsed.hash) {
        const hashMatch = parsed.hash.match(/gid=(\d+)/);
        if (hashMatch) gid = hashMatch[1];
      }
      const pubUrl = new URL(`https://docs.google.com/spreadsheets/d/e/${pubMatch[1]}/pub`);
      pubUrl.searchParams.set('output', 'csv');
      if (gid) pubUrl.searchParams.set('gid', gid);
      return pubUrl.toString();
    }
    const idMatch = parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    if (!idMatch) {
      throw new Error("Impossible d'extraire l'identifiant de la feuille Google Sheets.");
    }
    const sheetId = idMatch[1];
    let gid = parsed.searchParams.get('gid');
    if (!gid && parsed.hash) {
      const hashMatch = parsed.hash.match(/gid=(\d+)/);
      if (hashMatch) gid = hashMatch[1];
    }
    const exportUrl = new URL(`https://docs.google.com/spreadsheets/d/${sheetId}/export`);
    exportUrl.searchParams.set('format', 'csv');
    if (gid) exportUrl.searchParams.set('gid', gid);
    return exportUrl.toString();
  }

  if (
    parsed.searchParams.get('output') === 'csv' ||
    parsed.searchParams.get('format') === 'csv' ||
    /\.csv($|\?)/i.test(full)
  ) {
    return full;
  }

  throw new Error(
    "Lien non reconnu. Collez l'URL de votre Google Sheet ou un lien d'export CSV direct."
  );
}

module.exports = {
  parseDilemmasCsv,
  parseCsvRows,
  detectDelimiter,
  googleSheetToCsvUrl,
  looksLikeHeader,
};
