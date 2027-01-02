// Starting settings, used until you save something in the admin panel (/admin). After that the panel wins.
const off = () => ({ everflow: 'off', urls: [] });
export const defaults = env => ({
  everflow: { domain: env.EF_TRACKING_DOMAIN || '', nid: env.EF_NID || '' },
  integrations: {
    webvork: { type: 'webvork', url: 'https://api.webvork.com/v1/new-lead' },
  },
  sites: {
    'cystinorm-it': {
      integration: 'webvork', offerId: '117', country: 'IT', lang: 'it', dialCode: '39', origins: ['*'],
      postbacks: { lead: off(), confirmed: { everflow: 'main', urls: [] }, rejected: off(), trash: off() },
    },
  },
});
export const STAGES = ['lead', 'confirmed', 'rejected', 'trash'];
