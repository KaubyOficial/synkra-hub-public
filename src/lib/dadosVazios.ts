import { SCHEMA_VERSION, type HubData } from './types.ts'

/**
 * O `hub-data.json` SEM nenhum projeto. É o que o build do modo nuvem leva no lugar do arquivo real:
 *
 *  · o site é público (qualquer um baixa o JavaScript sem entrar), então nada da memória pode ir no pacote (NFR1);
 *  · a máquina do Cloudflare não tem a pasta de memória, então o `sync` não tem de onde ler.
 *
 * Os dados verdadeiros chegam depois do login, pela chave `/api/data` da tabela `snapshot`.
 */
export const DADOS_VAZIOS: HubData = {
  generatedAt: new Date(0).toISOString(),
  memoryDir: '',
  sourceMtime: 0,
  schemaVersion: SCHEMA_VERSION,
  projects: [],
  reminders: [],
}
