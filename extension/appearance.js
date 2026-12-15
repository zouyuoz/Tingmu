// Even thumb travel, with the original 100% size at the midpoint.
// The stored value and displayed label are the actual percent of base size.
const captionAppearance = {
  defaults: {backgroundAlpha:75, fontWeight:null, bold:true, fontScale:100, speakerColors:false},
  weight({fontWeight,bold}) {
    if (!Number.isFinite(fontWeight)) return bold === false ? 400 : 700;
    return Math.max(300,Math.min(900,Math.round(fontWeight/100)*100));
  },
  sizeAt(step) {
    const t = Math.min(10, Math.max(0, step)) / 5;
    // Keep the old 75% preference exactly representable.
    if (step === 3) return 75;
    return Math.round(100 * (t <= 1 ? 2 ** (t - 1) : 1.25 ** (t - 1)));
  },
  stepFor(percent) {
    const value = Math.min(125, Math.max(50, Number(percent) || 100));
    return Math.round(5 + 5 * Math.log(value / 100) / Math.log(value <= 100 ? 2 : 1.25));
  },
  clamp(percent) {
    return Math.min(125, Math.max(50, Number(percent) || 100));
  },
  apply(element, settings) {
    element.style.backgroundColor = `rgba(0, 0, 0, ${settings.backgroundAlpha / 100})`;
    element.style.fontFamily = '"Noto Sans TC","Microsoft JhengHei",sans-serif';
    element.style.fontWeight = String(this.weight(settings));
  }
};
