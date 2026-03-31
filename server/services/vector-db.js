const lancedb = require('vectordb');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const config = require('../config');
const { getEmbedding, getEmbeddings } = require('./embedding');
const logger = require('../utils/logger');

let db = null;

async function getDb() {
  if (db) return db;

  const dbPath = config.paths.vectorStore;
  if (!fs.existsSync(dbPath)) {
    fs.mkdirSync(dbPath, { recursive: true });
  }

  db = await lancedb.connect(dbPath);
  return db;
}

async function addDocuments(tableName, documents) {
  const database = await getDb();
  const texts = documents.map((d) => d.text);
  const embeddings = await getEmbeddings(texts);

  const records = documents.map((doc, i) => ({
    id: doc.id || uuidv4(),
    text: doc.text,
    vector: embeddings[i],
    source: doc.source || '',
    page: doc.page || 0,
    metadata: JSON.stringify(doc.metadata || {}),
  }));

  const tables = await database.tableNames();

  if (tables.includes(tableName)) {
    const table = await database.openTable(tableName);
    await table.add(records);
    logger.info(`Added ${records.length} records to table: ${tableName}`);
  } else {
    await database.createTable(tableName, records);
    logger.info(`Created table ${tableName} with ${records.length} records`);
  }

  return records.length;
}

async function search(tableName, query, topK = 5) {
  const database = await getDb();
  const tables = await database.tableNames();

  if (!tables.includes(tableName)) {
    throw new Error(`数据表 ${tableName} 不存在`);
  }

  const queryEmbedding = await getEmbedding(query);
  const table = await database.openTable(tableName);

  const results = await table.search(queryEmbedding).limit(topK).execute();

  return results.map((r) => ({
    id: r.id,
    text: r.text,
    source: r.source,
    page: r.page,
    score: r._distance,
    metadata: JSON.parse(r.metadata || '{}'),
  }));
}

async function listTables() {
  const database = await getDb();
  return database.tableNames();
}

async function deleteTable(tableName) {
  const database = await getDb();
  await database.dropTable(tableName);
  logger.info(`Deleted table: ${tableName}`);
}

module.exports = { addDocuments, search, listTables, deleteTable };
