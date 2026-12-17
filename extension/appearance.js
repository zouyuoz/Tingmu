const captionAppearance = {
  defaults: {backgroundAlpha:75, fontWeight:null, bold:true, fontScale:100, speakerColors:false},
  weight({fontWeight,bold}) {
    if (!Number.isFinite(fontWeight)) return bold === false ? 400 : 700;
    return Math.max(300,Math.min(900,Math.round(fontWeight/100)*100));
  },
  sizeAt(step) {
    return 25 * (1 + Math.max(0, Math.min(7, Math.round(step))));
  },
  stepFor(percent) {
    // Snap preferences from older versions to the nearest displayed percentage.
    return Math.max(0, Math.min(7, Math.round((Number(percent) || 100) / 25) - 1));
  },
  multiplier(percent) {
    return Math.sqrt(this.sizeAt(this.stepFor(percent)) / 100);
  },
  apply(element, settings) {
    element.style.backgroundColor = `rgba(0, 0, 0, ${settings.backgroundAlpha / 100})`;
    element.style.fontFamily = '"Noto Sans TC","Microsoft JhengHei",sans-serif';
    element.style.fontWeight = String(this.weight(settings));
  }
};
