(() => {
  const finish = () => {
    globalThis.__lathePreviewComposition?.resolve();
    delete globalThis.__lathePreviewComposition;
  };
  document.addEventListener(
    "compositionstart",
    () => {
      finish();
      globalThis.__lathePreviewComposition = Promise.withResolvers();
    },
    true,
  );
  document.addEventListener("compositionend", finish, true);
  document.addEventListener("blur", finish, true);
})();
