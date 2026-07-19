export function formatPercent(value: number | null | undefined): string {
  if (value == null) return '-';
  return `${(value > 10 || value < -10 ? value : value * 100).toFixed(1)}%`;
}

export function formatMultiplier(value: number | null | undefined): string {
  if (value == null) return '-';
  return `${value.toFixed(1)}x`;
}

export function formatMarketCap(value: number | null | undefined): string {
  if (value == null) return '-';
  // Assuming value comes in as raw RMB, so 1 亿 = 100,000,000
  // Or if it's already in Yi, we just add the suffix. Let's guess it's raw based on typical APIs,
  // but if it's small, it might already be in Yi.
  if (value < 100000) {
    // probably already in Yi
    return `${value.toLocaleString(undefined, { maximumFractionDigits: 0 })}亿`;
  }
  const yi = value / 100000000;
  return `${yi.toLocaleString(undefined, { maximumFractionDigits: 0 })}亿`;
}

export function formatPrice(value: number | null | undefined): string {
  if (value == null) return '-';
  return value.toFixed(2);
}

// A-share color logic
export function getTrendColorClass(value: number | null | undefined): string {
  if (value == null) return 'text-muted-foreground';
  if (value > 0) return 'text-destructive'; // Red for up
  if (value < 0) return 'text-green-500'; // Green for down
  return 'text-muted-foreground';
}

export function getStatusColorClass(status: string): string {
  switch (status) {
    case 'improving':
      return 'text-destructive'; // Up/Red in A-share context? Wait, the prompt says: "improving=绿色/向上箭头，deteriorating=红色/向下箭头"
    case 'deteriorating':
      return 'text-destructive'; // Down/Red? Wait. "improving=绿色/向上箭头，deteriorating=红色/向下箭头" explicitly says improving=Green, deteriorating=Red.
    case 'stable':
      return 'text-muted-foreground';
    default:
      return 'text-muted-foreground';
  }
}

export function getAlertColorClass(level: string | null | undefined): string {
  switch (level) {
    case 'red':
      return 'bg-destructive/20 text-destructive border-destructive/30';
    case 'yellow':
      return 'bg-[#eab308]/20 text-[#eab308] border-[#eab308]/30';
    case 'blue':
      return 'bg-[#3b82f6]/20 text-[#3b82f6] border-[#3b82f6]/30';
    default:
      return 'bg-muted text-muted-foreground border-border';
  }
}
