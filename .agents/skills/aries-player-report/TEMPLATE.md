# Report template

Write in the user's language. Every table carries counts, not only rates. Mark each assessment 🔴 (a cliff costing many players), 🟠 (worth investigating) or 🟢 (working).

```markdown
# <Game> — Informe de comportamiento de jugadores

<Juego (app_id)>, instalaciones del <día> al <día> (UTC), <N> instalaciones. Cohortes con D1 cerrado: <días>. Versiones: <versiones>. Datos actualizados: <refreshed_at>.

**Conclusión:** <los dos o tres problemas que más jugadores cuestan, en una frase cada uno>.

## Cambios desde el informe anterior
<informe anterior: fecha e instalaciones que cubría; "Primer informe" y nada más si no lo hay>
| Métrica | Antes (n) | Ahora (n) | Versión responsable |
<cada cifra principal del informe anterior; versión responsable solo si el cambio se ve dentro de cada red, si no "mezcla de canales" o "ventana distinta">

## 1. Resumen
| Métrica | Valor | n | Valoración |
<retención D1, minutos de juego alcanzados (5/10/30), fin del ciclo de apertura, muro de dificultad principal, recuperación tras fallo>

## 2. ¿Cuánto juegan?
<curva de playtime_reach: primera sesión, D0, D1; medianas por cohorte; dónde cae más>

## 3. Onboarding y ciclo de apertura
<onboarding_funnel y journey_funnel paso a paso; hitos follow-on por D1; D1 según hasta dónde llegaron>

## 4. Progresión y dificultad
<encuentros ordenados por menor victoria al primer intento; el muro principal con pacing + recuperación + atascos; segmentos si los hay; por qué (hipótesis)>

## 5. Recuperación tras fallar
<encounter_recovery: fallaron, reintentaron, se recuperaron, intentos y minutos hasta ganar, reintentos antes de rendirse>

## 6. Anuncios
<por emplazamiento: impresiones, salidas en 60 s, fatiga; ¿causan abandono? solo si los datos lo muestran>

## 7. Retención y sesiones
<D1/D3/D7 por cohorte (vacío = día no cerrado), sesiones por usuario, mediana de sesión>

## 8. Economía y monetización
<fuentes y sumideros de moneda, ingresos, ingreso por instalación, conversión de ofertas>

## 9. Adquisición
<por fuente, red, campaña y creatividad: instalaciones, D1, ingresos, gasto y CPI si hay>

## 10. Qué cambiaría primero
| Prioridad | Cambio | Jugadores afectados | Métrica que debería moverse |

## 11. Objetivos para la próxima versión
| KPI | Actual (n) | Objetivo |

## 12. Qué falta medir
<cada sección "sin datos" y cada hipótesis sin corroborar, con el evento, propiedad de contexto o configuración que lo resolvería>

### Fuentes
<tablas de aries_metrics consultadas, con fechas>
```
