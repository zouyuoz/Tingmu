const captionAppearance = {
  defaults: {backgroundAlpha:75, fontWeight:null, bold:true, fontScale:100, speakerColors:false, captionPosition:null, rightScroll:false},
  position({captionPosition,rightScroll}) {
    if (['left','center','right'].includes(captionPosition)) return captionPosition;
    return rightScroll ? 'right' : 'center';
  },
  weight({fontWeight,bold}) {
    if (!Number.isFinite(fontWeight)) return bold === false ? 400 : 700;
    return Math.max(300,Math.min(900,Math.round(fontWeight/100)*100));
  },
  // YouTube advances by a quarter of the base size per menu step.
  sizes: [50,75,100,150,200,300,400],
  sizeAt(step) {
    return this.sizes[Math.max(0, Math.min(this.sizes.length-1, Math.round(step)))];
  },
  stepFor(percent) {
    // Snap preferences from older versions to the nearest displayed percentage.
    const value = Number(percent) || 100;
    return this.sizes.reduce((best,n,i) =>
      Math.abs(n-value) < Math.abs(this.sizes[best]-value) ? i : best, 0);
  },
  multiplier(percent) {
    return .5 + this.stepFor(percent) / 4;
  },
  fontPixels(height, percent) {
    return height / 22.5 * this.multiplier(percent);
  },
  apply(element, settings) {
    element.style.lineHeight = 'normal';
    element.style.padding = '0 .25em';
    element.style.backgroundColor = `rgba(8, 8, 8, ${settings.backgroundAlpha / 100})`;
    // Windows may expose only named instances when matching the system family.
    // Register the installed variable face once with its full weight range.
    if (!this.localTC && typeof FontFace !== 'undefined') {
      this.localTC = new FontFace('Tingmu Caption TC', 'local("Noto Sans TC")', {weight:'100 900'});
      document.fonts.add(this.localTC);
    }
    element.style.fontFamily = '"YouTube Noto",Roboto,Arial,Helvetica,Verdana,"PT Sans Caption","Tingmu Caption TC","Noto Sans TC",sans-serif';
    element.style.fontWeight = String(this.weight(settings));
  }
};
