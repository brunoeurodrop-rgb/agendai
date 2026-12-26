// Formatação única de moeda para todo o app. Resultado: R$ 1.234,56
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })

export function formatBRL(value: number | string | null | undefined): string {
  const n = Number(value ?? 0)
  // Intl usa espaço não separável após "R$"; trocamos por espaço comum para ficar igual em todo lugar
  return brl.format(Number.isFinite(n) ? n : 0).replace(/\u00a0/g, ' ')
}
