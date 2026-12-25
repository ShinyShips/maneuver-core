import type { OperatorBrowserEffects } from './utilitiesOperatorService';

export const defaultOperatorBrowserEffects: OperatorBrowserEffects = {
  async copyText(text) {
    await navigator.clipboard.writeText(text);
  },
  downloadText({ fileName, text, mediaType }) {
    const url = URL.createObjectURL(new Blob([text], { type: mediaType }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
    URL.revokeObjectURL(url);
  },
};
