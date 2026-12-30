# Design Specification - Apple Store Reference

Extraído via REA/CDP da página: https://www.apple.com/br/store
Data: 2026-12-29

## Tokens Extraídos

### Cores

| Token | Valor | Uso |
|-------|-------|-----|
| `--color-canvas` | `#F5F5F7` | Fundo principal (body) |
| `--color-surface` | `#FFFFFF` | Cards e superfícies elevadas |
| `--color-elevated` | `#FAFAFC` | Superfícies secundárias |
| `--color-inset` | `#EBEBF0` | Áreas recuadas/inset |
| `--color-ink` | `#1D1D1F` | Texto primário |
| `--color-ink-secondary` | `rgba(0,0,0,0.8)` | Texto secundário (80% opacidade) |
| `--color-ink-muted` | `rgba(0,0,0,0.56)` | Texto terciário/muted |
| `--color-subtle` | `rgba(0,0,0,0.08)` | Bordas sutis (8% opacidade) |
| `--color-strong` | `rgba(0,0,0,0.16)` | Bordas fortes (16% opacidade) |
| `--color-accent` | `#0071E3` | Azul Apple (links, CTAs) |
| `--color-accent-hover` | `#0077ED` | Hover do accent |

### Tipografia

| Token | Valor |
|-------|-------|
| `--font-display` | `"SF Pro Display", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif` |
| `--font-sans` | `"SF Pro Text", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif` |
| `--font-mono` | `"SF Mono", ui-monospace, SFMono-Regular, monospace` |

| Propriedade | Valor |
|-------------|-------|
| `font-size` base | `17px` |
| `line-height` base | `25px` (1.47) |
| `letter-spacing` base | `-0.374px` |
| `font-weight` normal | `400` |
| `font-weight` medium | `500` |
| `font-weight` semibold | `600` |

### Acabamento

| Token | Valor |
|-------|-------|
| `--radius-sm` | `8px` |
| `--radius-md` | `12px` |
| `--radius-lg` | `18px` |
| `--radius-pill` | `980px` |
| `--shadow-sm` | `0 1px 2px rgba(0,0,0,0.04)` |
| `--shadow-md` | `0 2px 8px rgba(0,0,0,0.08)` |
| `--shadow-lg` | `0 4px 16px rgba(0,0,0,0.12)` |

### Espaçamento

| Token | Valor |
|-------|-------|
| `--space-1` | `4px` |
| `--space-2` | `8px` |
| `--space-3` | `12px` |
| `--space-4` | `16px` |
| `--space-5` | `20px` |
| `--space-6` | `24px` |
| `--space-8` | `32px` |
| `--space-10` | `40px` |
| `--space-12` | `48px` |

## Evidências

- **Body**: `background: rgb(245, 245, 247)`, `color: rgb(29, 29, 31)`
- **Font family**: `"SF Pro Text", "SF Pro Icons", "Helvetica Neue", Helvetica, Arial, sans-serif`
- **Base font**: `17px / 25px`, `letter-spacing: -0.374px`
- **Font faces capturadas**: SF Pro Display (200-600), SF Pro Text (200-600), SF Pro Icons (100-900), Graphik (300-400)
- **Viewport**: 1315x732 @ 1.4125dpr
- **Global nav**: altura 44px, z-index 9999, position absolute
- **Imagens de produto**: `object-fit: cover`, aspect-ratio variado (400/500, 200/130, etc.)

## Mapeamento para o Projeto

O projeto atual usa tema escuro "Grimório Tático". A referência Apple é tema claro minimalista.

**Decisão**: Manter a estrutura escura do projeto (apropriada para RPG/mesa), mas adotar:
1. **Lógica de opacidade** da Apple para bordas e texto secundário
2. **Escala tipográfica** da Apple (17px base, letter-spacing negativo)
3. **Sistema de radius** da Apple (8/12/18/980px)
4. **Sombras sutis** em vez de bordas duras
5. **Accent azul Apple** como cor de destaque primária (substituindo brass)

As cores semânticas (crimson, verdigris, mineral, copper) são mantidas para estados do jogo.
