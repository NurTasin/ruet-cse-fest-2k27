import { CityClient } from '@golden-hour/city-client';
import { loadConfig } from '../config.js';
import { openDatabase } from '../db/database.js';
import { DocumentService } from '../agent/docs.js';
import { LlmClient } from '../agent/llm.js';

async function main() {
  const config = loadConfig();
  const db = openDatabase(config.dbPath);
  const cityClient = new CityClient({ baseUrl: config.cityUrl, apiKey: config.cityKey });
  const visionClient = config.visionModel
    ? new LlmClient({
        apiKey: config.visionApiKey,
        baseUrl: config.visionBaseUrl || config.llmBaseUrl,
        model: config.visionModel,
      })
    : null;
  const docs = new DocumentService(db, visionClient);

  console.log(`Indexing bank documents from ${config.cityUrl}/v1/documents into ${config.dbPath}...`);
  const result = await docs.syncBaseDocuments(cityClient);
  console.log(`Indexed ${result.indexed} documents (${result.pdfs} PDFs).`);
  db.close();
}

main().catch((err) => {
  console.error('Document indexing failed:', err);
  process.exit(1);
});
