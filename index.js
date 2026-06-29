const express = require('express');
const axios = require('axios');
const { parse } = require('csv-parse/sync');

const app = express();

const SHEET_URL = process.env.SHEET_URL;

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^a-zа-я0-9]+/gi, ' ')
    .trim();
}

function parsePrice(value) {
  if (value === undefined || value === null) return null;

  const cleaned = String(value)
    .replace(/\s+/g, '')
    .replace(',', '.')
    .trim();

  const number = Number(cleaned);

  return Number.isFinite(number) ? number : null;
}

async function loadRows() {
  if (!SHEET_URL) {
    throw new Error('SHEET_URL is not set');
  }

  const response = await axios.get(SHEET_URL);
  const csvText = response.data;

  return parse(csvText, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true
  });
}

function findNameColumn(row) {
  const possible = [
    'Название аромата',
    'Наименование',
    'name',
    'Name'
  ];

  return possible.find(key => Object.prototype.hasOwnProperty.call(row, key));
}

function findVolumeColumn(volume) {
  const v = String(volume || '')
    .toLowerCase()
    .replace(',', '.')
    .replace(/\s+/g, '')
    .replace('мл.', '')
    .replace('мл', '')
    .trim();

  const map = {
    '2': ['2 мл.', '2 мл', '2_ml', '2ml'],
    '3': ['3 мл.', '3 мл', '3_ml', '3ml'],
    '5': ['5 мл.', '5 мл', '5_ml', '5ml'],
    '10': ['10 мл.', '10 мл', '10_ml', '10ml'],
    '15': ['15 мл.', '15 мл', '15_ml', '15ml'],
    '20': ['20 мл.', '20 мл', '20_ml', '20ml'],
    '30': ['30 мл.', '30 мл', '30_ml', '30ml']
  };

  return map[v] || null;
}

function getCellByPossibleColumns(row, possibleColumns) {
  for (const column of possibleColumns) {
    if (Object.prototype.hasOwnProperty.call(row, column)) {
      return row[column];
    }
  }

  return undefined;
}

app.get('/health', (req, res) => {
  res.json({
    ok: true,
    service: 'price-api'
  });
});

app.get('/price', async (req, res) => {
  try {
    const perfumeQuery = req.query.perfume;
    const volumeQuery = req.query.volume;

    if (!perfumeQuery || !volumeQuery) {
      return res.status(400).json({
        found: false,
        error: 'perfume and volume are required'
      });
    }

    const rows = await loadRows();
    const volumeColumns = findVolumeColumn(volumeQuery);

    if (!volumeColumns) {
      return res.status(400).json({
        found: false,
        error: 'Unsupported volume',
        requested_volume: volumeQuery
      });
    }

    const normalizedQuery = normalize(perfumeQuery);

    let bestMatch = null;

    for (const row of rows) {
      const nameColumn = findNameColumn(row);
      if (!nameColumn) continue;

      const name = row[nameColumn];
      const normalizedName = normalize(name);

      if (
        normalizedName.includes(normalizedQuery) ||
        normalizedQuery.includes(normalizedName)
      ) {
        bestMatch = {
          row,
          name
        };
        break;
      }
    }

    if (!bestMatch) {
      return res.json({
        found: false,
        query: perfumeQuery,
        message: `Не нашла аромат "${perfumeQuery}" в прайсе`
      });
    }

    const rawPrice = getCellByPossibleColumns(bestMatch.row, volumeColumns);
    const price = parsePrice(rawPrice);

    if (!price) {
      return res.json({
        found: false,
        perfume: bestMatch.name,
        requested_volume: volumeQuery,
        message: `Для ${bestMatch.name} нет цены на ${volumeQuery} мл`
      });
    }

    const formattedPrice = price.toLocaleString('ru-RU');
    const volumeText = `${String(volumeQuery).replace(/[^\d]/g, '')} мл`;

    return res.json({
      found: true,
      perfume: bestMatch.name,
      volume: volumeText,
      price,
      formatted_price: formattedPrice,
      message: `${bestMatch.name} ${volumeText} — ${formattedPrice} ₽`
    });
  } catch (error) {
    console.error(error);

    return res.status(500).json({
      found: false,
      error: error.message
    });
  }
});

app.get('/search', async (req, res) => {
  try {
    const query = req.query.q;

    if (!query) {
      return res.status(400).json({
        found: false,
        error: 'q is required'
      });
    }

    const rows = await loadRows();
    const normalizedQuery = normalize(query);

    const matches = rows
      .map(row => {
        const nameColumn = findNameColumn(row);
        if (!nameColumn) return null;

        const name = row[nameColumn];
        const normalizedName = normalize(name);

        if (
          normalizedName.includes(normalizedQuery) ||
          normalizedQuery.includes(normalizedName)
        ) {
          return { perfume: name };
        }

        return null;
      })
      .filter(Boolean)
      .slice(0, 10);

    res.json({
      found: matches.length > 0,
      query,
      matches
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      found: false,
      error: error.message
    });
  }
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Price API running on port ${PORT}`);
});
