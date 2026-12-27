# SPEC-core — simulação

## Estado da run
depth (m), speed (m/s), health (int, inicia 3), ore (int), combo (int), elapsed (ms), seed.
Fim da run: health <= 0 ou elapsed >= 120000.

## Loop fixo
Passo de 16ms. Obstáculos gerados com antecedência de 1200ms, tipo sorteado, aproximam-se da linha de golpe em y=0.8*altura.

## Input
Um comando: strike(). Janela de avaliação por distância à linha:
- perfeito: |d| <= 90ms  → crit, ore * 3.0, sem dano, combo +1
- bom:      |d| <= 190ms → ore normal, combo +1
- erro:     fora da janela ou sem obstáculo → health -1, combo = 0

## Tipos de obstáculo
- vein:  dá ore. base 1.
- hazard (gás/rocha): janela reduzida a 120ms. Acerto perfeito dá ore 2. Erro custa 2 de vida.
- hazard só pode ser golpeado; não existe esquiva.

## Fórmulas (src/sim/balance.ts)
speed(d)        = min(9.0, 3.2 + 0.004 * d)
spacing(d, pb)  = clamp(900 - 4*min(d,120) - 0.15*pb, 380, 900)   // ms
hazardRatio(d, pb) = clamp(0.18 + 0.0022*d + 0.001*pb, 0.18, 0.62)
oreValue(d)     = (1 + floor(d/25)) * (1 + 0.08*combo)
pb = recorde pessoal em metros.

## Invariantes testáveis
- Mesma seed + mesma sequência de inputs = mesmo resultado exato.
- depth nunca decresce.
- health nunca sobe durante a run.
- hazardRatio nunca sai de [0.18, 0.62].
- 1000 runs com bot de precisão 0.85 devem dar sobrevivência média entre 50% e 60% na faixa do PB.

## Proibições
Sem física, sem aceleração de queda, sem power-up dentro da run na v1.
