    /* ---- what a build that collected shop sales left behind (08g-shop-left.js) ----
     *
     * `shopLeftover` trims old collection rows, takes back a sale left mid-mint, and resolves { shops, owed, left,
     * before, due } for the card shown once; `shopLeftTold` says it was shown. */
    shopLeftover: function () { return shopLeftover(); },
    shopLeftTold: function () { shopLeftTold(); },

