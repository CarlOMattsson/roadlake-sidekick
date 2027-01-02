# Vanliga frågor

[English](faq.md)

<!-- description: Korta svar om vad Sidekick är, vad Claude ser, licens och pris, drift och Android-appen, med länkar till sidan som förklarar mer. -->

Korta svar på det folk brukar undra innan de installerar. Varje svar länkar till sidan som förklarar mer.

## Produkten

### Vad är Sidekick?

Sidekick är en personlig assistent som du kör på din egen server. Du sköter uppgifter, dagbok, kontakter och inköp genom att prata med Claude, och rummen öppnas i samtalet när du vill klicka själv. [Läs hur samtalet och rummen hänger ihop](guide/README.sv.md).

### Behöver jag Claude?

Ja. Claude är gränssnittet, och Android-appen är en andra yta mot samma rum. En valfri [webbyta](operate/web-workspace.sv.md) för din egen dator visar Arbete, Kontakter och uppgiftsgranskningen, men den har ingen chatt och ersätter inte Claude. [Läs vad Android-appen gör](guide/android-app.sv.md).

### Vilken Claude-plan behöver jag?

En plan som stöder anpassade connectors, alltså kopplingar till egna servrar. På Team och Enterprise lägger en organisationsägare till connectorn först. [Läs hur du ansluter Claude](operate/connect-claude.sv.md).

### Är Sidekick färdigt?

Ja, det finns releaser, var och en med en signerad containeravbild och en signerad Android-APK ([senaste releasen](https://github.com/CarlOMattsson/roadlake-sidekick/releases/latest)). Före version 1.0 kan en release ändra saker på sätt som bryter bakåt. Den används dagligen med Claude, med Android-appen på en riktig telefon och på Linux; macOS är ännu inte provat. [Se vad som är provat](maintainers/release.sv.md).

### Varför är rummen på svenska?

Svenska är förval. Sätt `SIDEKICK_MCP_APP_LOCALE=en` på servern för engelska etiketter. [Läs mer om språk](reference/languages.sv.md).

## Data och integritet

### Var ligger mina data?

I PostgreSQL på din egen server. Sidekick skickar ingen telemetri och har ingen central tjänst. [Läs vem som ser vad](explanation/security-and-privacy.sv.md).

### Läser Claude min dagbok?

Som förval kan Claude det: sätter du ingen `SIDEKICK_MCP_OAUTH_SCOPES` får connectorn läsa och skriva i dagboken. Vill du hålla Claude utanför sätter du en lista utan `journal:read`, eller stänger av rummet Dagbok ([vad connectorn får göra](operate/connect-claude.sv.md)). Det Claude läser, också texten i dina inlägg, delas med Claude. [Läs vad Claude ser](explanation/security-and-privacy.sv.md#vad-claude-ser).

### Skickas mina data till någon AI-leverantör?

Sidekick anropar ingen språkmodell på egen hand. Claude ser det som dess behörigheter tillåter. Slår du på minnet skickas text till den modellleverantör du själv har ställt in. [Läs om minnet](guide/control-and-memory.sv.md).

### Kan jag radera något för gott?

En del saker. En uppgift kan du radera för gott i Android-appen, i papperskorgen under Inställningar, efter bekräftelse, när telefonen har den separata rättigheten för det (`companion:work:erase`, med när du parar med `--preset app`). Från Claude och rummen går allt till papperskorgen och kan återställas. Den som sköter servern tömmer hela papperskorgen med ett kommando. Dagboksinlägg och varor går inte att radera för gott alls, varken i appen, i Claude eller av den som sköter servern. Borttagna dagboksfoton raderas med sina filer när papperskorgen töms, och tar du tillbaka samtycket att spara en kategori av [hälsodata](guide/README.sv.md#hälsodata) raderas den. [Läs hur du tömmer papperskorgen](operate/empty-trash.sv.md).

## Licens och pris

### Vad kostar Sidekick?

Ingenting. Alla funktioner finns utan licensnyckel. En frivillig nyckel tar bort påminnelsen om gratisversionen, och priserna för den finns i tabellen. [Se pristabellen](explanation/licensing.sv.md#priser).

### Vad händer när nyckeln går ut?

Påminnelsen kommer tillbaka. Inget annat ändras: dina data och alla funktioner är som förut. [Läs vad nyckeln gör](explanation/licensing.sv.md).

### Hur får jag nyckeln när jag har köpt?

Nyckeln skickas med e-post när betalningen är klar. Betalningen sker i Polars kassa. Nycklar säljs inte än. [Läs hur köpet går till](explanation/licensing.sv.md#så-köper-du).

### Är det öppen källkod?

Nej. Sidekick är källtillgängligt: du kan läsa och ändra koden, men licensen sätter gränser för spridning och försäljning. Licenstexten gäller, och sammanfattningen är inte licensen. [Läs licensen i klartext](explanation/licensing.sv.md).

### Får en konsult installera det åt mig?

Ja. En konsult eller byrå får installera, anpassa och sköta Sidekick på din egen installation och ta betalt för arbetet. De får inte ta betalt för programmet, för nycklar eller för tillgång, och de får inte erbjuda Sidekick som en hostad tjänst. [Läs vad licensen tillåter](explanation/licensing.sv.md).

## Drift

### Kan jag köra utan publik adress?

Ja, på två sätt: jobbpaketet kör Sidekick på en laptop mot Claude Desktop lokalt. Som utvecklare kan du också låta Claude Desktop starta Sidekick på din egen dator. Claude på webben och i telefonen behöver en publik HTTPS-adress. [Välj din väg](start/README.sv.md).

### Hur uppdaterar jag?

Ta en backup först. Uppdatera sedan till en signerad releaseavbild med `update.sh`, som bara visar planen tills du lägger till `--apply`, eller uppdatera från källkoden. [Läs hur du uppdaterar](operate/update.sv.md).

### Hur flyttar jag mina data?

Ta en backup i den gamla installationen, starta den nya från en tom databas och importera backupen med samma nyckel. Telefoner, inloggningar och licensnyckeln följer inte med och får göras om. [Läs hur du flyttar data](operate/move-data.sv.md).

## Android

### Finns det en iOS-app?

Nej. Det finns en Android-app. Ladda ner den signerade APK:n från en release på GitHub, eller bygg den själv ur källkoden. [Läs om Android-appen](guide/android-app.sv.md).

### Behöver appen Googles tjänster?

Nej. Påminnelserna går via UnifiedPush och appen ntfy, utan Firebase. [Läs om widgeten och påminnelserna](guide/today-widget.sv.md).

### Kan jag skapa uppgifter i appen?

Ja, som reservväg när du inte kan prata. I Android-appen kan du lägga till en uppgift med + i rummet Arbete, ändra en uppgifts titel, anteckning, datum, plats och prioritet, och ändra ett projekts titel, status, beskrivning och datum. Du läser och bockar också av arbete, skriver och ändrar dagboksinlägg för hand, och skapar inköpslistor och lägger till varor. Du kan också flytta en uppgift, ett dagboksinlägg eller en vara till papperskorgen, ångra det direkt och hantera papperskorgen under Inställningar. Claude är fortfarande huvudvägen, och projekt skapar du genom att be Claude. [Läs vad appen gör och inte gör](guide/android-app.sv.md).
