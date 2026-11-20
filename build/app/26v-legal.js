  /* ---- TERMS and PRIVACY POLICY, in SETTINGS (Web/foxy-legal.js) ------------------------------------------------
   *
   * The texts the opening screen asks the person to agree to (foxy-tor-gate.js, `showWarning`), to be read again
   * later. Kept in the app, so they open with no connection and send nothing anywhere. The screen is foxy-legal.js's
   * own, drawn over home; the back button closes it. Apple's paste control over home's PASTE is asked again when it
   * opens and closes (`syncPreview` looks at what is on top of the button). */
  legalShow(which) {
    const L = window.FoxyLegal;
    if (!L || !L.show || !L.show(which, () => { if (this.syncPreview) this.syncPreview(); })) {
      this.toast('That page is not in this build.', true);
      return;
    }
    if (this.syncPreview) this.syncPreview();
  }
