// One entry per landing page. To add a page, copy a block and change it. The page only ever sends its ID.
export const PAGES = {
  'cystinorm-it': {
    buyer: 'webvork',
    country: 'IT',
    lang: 'it',
    offerId: '117',              // the buyer's offer ID
    dialCode: '39',
    origins: ['*'],               // '*' = accept from any site; or list addresses to restrict
    // Everflow events per stage. null = send nothing. 0 = the offer's main conversion. A number = that event ID.
    everflow: { lead: null, confirmed: 0 },
  },
};
