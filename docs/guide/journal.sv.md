# Dagbok

[English](journal.md)

<!-- description: Rummet Dagbok visar en dag eller en vecka, med sammanfattning, inlägg och foton. Så byter du dag, skriver för hand och låter Claude skriva åt dig. -->

Dagbok är rummet för det du vill minnas. Det öppnar på en dag, med flera inlägg per dag; i helskärm kan du byta till veckovy. Inlägg kan ha foton.

![Rummet Dagbok med en dag, veckonavigering, en sammanfattning av dagen och två inlägg.](../images/rooms/journal-day.png)

*Simulerad värd, påhittade data*

## Det här visar rummet

- **Datumet** som rubrik, med en remsa för veckans dagar under. En prick under en dag betyder att dagen har anteckningar.
- **Dagen i korthet**, en sammanfattning av dagen när det finns en.
- **Anteckningar**, dagens inlägg. Under en kort rubrik ser du början av sammanfattningen. Under en lång rubrik är den hopfälld: tryck på "Sammanfattning", eller "Din text" om du skrev den själv, för att läsa den på plats.
- **Gjort**, en hopfälld rad med det du blev klar med den dagen: uppgifter, steg och köpta varor. Öppen visar varje sort sina tre första rader, och "+N fler · Visa alla" öppnar resten av den sorten.
- **Filtrera på tagg**, en rad under veckoremsan. Den visas så snart någon anteckning har en tagg.

## Byt dag

Tryck på en dag i remsan. Pilarna bredvid veckan stegar en vecka i taget. Remsan visar inga framtida dagar.

## Skriv ett inlägg för hand

1. Tryck på + bredvid datumet.
2. Skriv inlägget.
3. Spara.

Det du skriver för hand går inte genom någon AI.

## Ändra ett inlägg

Öppna inlägget, välj ⋯ och sedan "Redigera". Du kan också trycka på titeln.

## Foton

Lägg till ett foto på dagen med "Lägg till foto" och, om du vill, en bildtext. Bildtexten är också det en skärmläsare säger. Tryck på ett foto för att se det större; pilarna stegar mellan dagens foton. I Android-appen kan du också dela bilder till Sidekick från en annan app; de hamnar på dagens datum.

I den stora vyn har ⋯:

- **Ändra bildtext.** Spara den tom för att ta bort bildtexten.
- **Ta bort foto.** Det tas bort utan fråga, och "Ångra" tar tillbaka det direkt, ett i taget med det senaste först. Ett borttaget foto står inte i papperskorgen i Kontroll, så när Ångra-raden är borta, till exempel när du har lämnat vyn, går det inte att ta tillbaka i appen. Filen raderas när [papperskorgen töms](../operate/empty-trash.sv.md) på servern, och en säkerhetskopia som togs dessförinnan kan fortfarande ha den.

Veckovyn visar varje dags foton som en rad små bilder under anteckningarna, med "+N" när det finns fler än raden rymmer. Tryck på en för att öppna den.

Foton och bildtexter skickas aldrig till Claudes minne.

## Berätta om dagen för Claude

En tom dag visar knappen "Berätta om dagen". Då frågar Claude om dagen och sparar det i dagboken. Du kan också skriva direkt i samtalet, till exempel "skriv i dagboken att …".

## Tagga en anteckning och hitta anteckningar efter tagg

Öppna anteckningen och tryck på "Lägg till tagg", eller "Ändra taggar" om den redan har några. Skriv en tagg och tryck på Retur, eller tryck på någon av "Dina taggar" för att återanvända en. En arkiverad anteckning visar sina taggar men kan inte ändras. Ett utkast kan taggas medan du granskar det.

Tryck på en eller flera taggar i "Filtrera på tagg", högst fem åt gången, så ersätts dagen av "Taggade anteckningar": anteckningarna som har alla valda taggar från de senaste 12 månaderna, sorterade på sin dag med den nyaste dagen först. Inom en dag kommer en anteckning utan klockslag sist. Listan visar 50 anteckningar åt gången. "Visa fler" visar nästa 50 (misslyckas det står "Det gick inte att hämta fler." under listan med "Försök igen", och de poster som redan visas ligger kvar), och när alla visas lägger den till de 12 månaderna före det äldsta året som visas. "Rensa (N)", där N är antalet valda taggar, går tillbaka till dagen.

## Granska ett utkast

När ett inlägg har tagits fram ur en källtext med hjälp av AI stannar det som utkast. Det förblir ett utkast tills du har ändrat det, godkänt det eller avvisat det.

## Det här ber du hellre Claude om

- Skriva ett inlägg åt dig utifrån det du berättar.
- Lägga till något i dagens inlägg.
- Skriva eller byta ut sammanfattningen av en dag.
- Koppla ett inlägg till en kontakt eller ett projekt.
- Tagga inlägg och hitta inlägg efter tagg. `list_journal_entries` filtrerar med `tags` och `tag_match` (`any` eller `all`); Claude återanvänder befintliga taggar med `list_tags`, som kräver `projects:read` och bara visar de sorters poster du får läsa.

## Scopes som rummet behöver

En scope är en behörighet som servern kontrollerar vid varje anrop.

| För att | Scopes |
| --- | --- |
| Läsa | `journal:read` |
| Skriva och ändra | `journal:write` |

Sätter du ingen lista med scopes har Claudes connector båda. [Läs vad connectorn får göra](../operate/connect-claude.sv.md).

:::caution[Claude läser dagbokstexten]
Med `journal:read` kan Claude läsa dina inlägg, också själva texten. Det Claude läser lämnar din server och delas med Claude. [Läs vem som ser vad](../explanation/security-and-privacy.sv.md).
:::
