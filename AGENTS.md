# AGENTS.md — PROFUNDEZAS

## Projeto
Jogo hybrid-casual de timing. TypeScript + Phaser 3 + Vite. Alvo: Android/iOS via Capacitor.

## Estrutura
src/sim/       Simulação pura. Zero DOM, zero Phaser, zero import de render.
src/render/    Phaser, assets, juice.
src/ui/        Telas, overlays.
src/meta/      Economia, gacha, energia, streak.
src/store/     Persistência (IndexedDB, versionada).
tests/         Vitest. Espelha src/sim/ e src/meta/.

## Regras invioláveis
1. src/sim/ é determinística. Todo RNG vem de um PRNG com semente injetada. Nunca Math.random.
2. Simulação e render são separados por uma fila de eventos. O render consome eventos, nunca lê estado da sim.
3. Toda tarefa de render é proibida de alterar src/sim/. Se precisar de dado novo, o dado vem por evento.
4. Toda função de sim ou de economia tem teste. PR sem teste não entra.
5. Nenhum número mágico solto no código. Tudo em src/sim/balance.ts ou src/meta/economy.ts, tipado e exportado.
6. Sem dependência nova sem justificar em uma linha no topo do arquivo.
7. Nada de monetização hardcoded na UI. Toda oferta lê de src/meta/offers.ts.
8. Comentários em português, identificadores em inglês.
9. Antes de finalizar: `pnpm test` e `pnpm build` precisam passar.
10. Se a spec conflitar com o código existente, pare e reporte. Não invente.

## Comandos
pnpm dev | pnpm test | pnpm test --watch | pnpm build | pnpm sim:bench (roda 1000 runs headless)

## Definição de pronto
Testes passando, build limpo, checklist da spec marcado item por item no fim da resposta, e nenhuma alteração fora dos diretórios permitidos pela tarefa.
