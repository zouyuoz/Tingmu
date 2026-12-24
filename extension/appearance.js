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
    // Windows may expose only named instances when matching the system family.
    // Register the installed variable face once with its full weight range.
    if (!this.localTC && typeof FontFace !== 'undefined') {
      this.localTC = new FontFace('Tingmu Caption TC', 'local("Noto Sans TC")', {weight:'100 900'});
      document.fonts.add(this.localTC);
    }
    element.style.fontFamily = '"Tingmu Caption TC","Noto Sans TC","Microsoft JhengHei",sans-serif';
    element.style.fontWeight = String(this.weight(settings));
  }
};
