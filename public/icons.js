(()=>{
  const icons={
    logo:"M5 3h14v18H5z M10 8l6 4-6 4z",
    grid:"M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
    wave:"M2 10v4m5-9v14m5-17v20m5-16v12m5-8v4",
    history:"M3 11a9 9 0 1 1 2 7M3 4v7h7m2-4v6l4 2",
    settings:"M4 7h7m4 0h5M4 17h4m4 0h8M15 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0M12 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
    plus:"M5 12h14M12 5v14",
    search:"M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6",
    folder:"M2 7V5a1 1 0 0 1 1-1h6l3 3h9q1 0 1 1v11q0 1-1 1H3q-1 0-1-1V7z M3 10h18",
    import:"M12 16V3m-5 5 5-5 5 5M3 15v5h18v-5",
    screen:"M3 4h18v13H3zM12 17v4m-5 0h10",
    note:"M5 3h14v13l-5 5H5zM14 21v-5h5M9 8h6m-6 4h4",
    video:"M3 5h18v14H3zM10 9l5 3-5 3z"
  };
  for(const el of document.querySelectorAll("[data-icon]")){
    el.insertAdjacentHTML("afterbegin",'<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[el.dataset.icon]+'"/></svg>');
  }
})();
