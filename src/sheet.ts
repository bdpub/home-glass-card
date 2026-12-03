// The bottom sheet (HIG sheet, medium detent): Home's "Limits crossed" and the Activity log's event details.
export const sheetCss = `
  dialog.sheet { box-sizing: border-box; width: 100%; max-width: 480px; max-height: 85vh; margin: auto auto 0; padding: 0; border: 0;
                 border-radius: 16px 16px 0 0; background: var(--card-background-color); color: var(--primary-text-color);
                 font-family: inherit; overflow: hidden; }
  dialog.sheet::backdrop { background: rgba(0,0,0,.45); }
  .sh { display: flex; flex-direction: column; max-height: 85vh; }
  .shh { display: flex; align-items: center; gap: 12px; padding: 8px 8px 8px 16px; border-bottom: 1px solid var(--divider-color); }
  .shh h2:focus { outline: none; }
  .shh h2 { flex: 1; margin: 0; font-size: 17px; line-height: 24px; font-weight: 700; }
  .shx { width: auto; min-height: 44px; padding: 0 14px; border-radius: 22px; font-size: 15px; font-weight: 600; }
  .shb { overflow-y: auto; padding: 0 16px max(16px, env(safe-area-inset-bottom)); }
`;
