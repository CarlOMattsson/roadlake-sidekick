# Samtalet och rummen

[English](README.md)

<!-- description: Så fungerar Sidekick. Claude gör det mesta när du frågar, och rummen visar resultatet och låter dig klicka direkt. -->

Du använder Sidekick i ett samtal med Claude, och rummen öppnas i samtalet när du vill se och ändra något själv. [Android-appen](android-app.sv.md) visar samma rum i telefonen. På din egen dator kan du också slå på en [webbyta](../operate/web-workspace.sv.md) för Arbete, Kontakter och uppgiftsgranskning; den är avstängd från början och har ingen chatt.

## Claude gör det mesta

Du ber Claude om det du vill ha gjort, med vanliga ord. Claude anropar då verktyg på din server genom MCP (Model Context Protocol), protokollet som låter Claude använda verktyg utanför samtalet. Du behöver inte kunna verktygens namn.

Många ändringar gör du lättast genom att fråga. Be om en ny uppgift, ett dagboksinlägg eller tio varor på en lista, så sköter Claude det. Vad Claude får läsa och ändra bestäms av de scopes, alltså behörigheter, som du har gett connectorn.

## Prata igenom dagen med Claude

Det effektivaste sättet att använda Sidekick är att prata med Claude i röstläget medan du går, cyklar eller kör bil. Du behöver inte diktera kommandon: låt Claude fråga om dagen och berätta fritt om det du har i huvudet. Ett samtal på tio minuter brukar ge en hel del uppgifter, dagboksanteckningar och kopplingar, och tankarna som snurrar får komma ur huvudet.

- Börja till exempel med: "Fråga mig hur dagen har varit och hjälp mig få ordning på allt jag behöver göra."
- Claude ställer följdfrågor om vem det gäller, när något ska vara klart och vad som hänger ihop. Sedan skapar Claude uppgifter, dagboksanteckningar och kontakter i Sidekick och kopplar ihop dem.
- Med andra connectors i Claude kan Claude dessutom gå igenom Slack, e-post och kalender för att lägga till uppgifter du missat och boka möten.
- Vill du att mejlen läses varje dag utan att du ber om det, se [En daglig rutin med automationer](../operate/daily-routine.sv.md): Claude kör en rutin du har godkänt och lämnar förslag som du tar ställning till.

## Rummen visar och låter dig klicka

Rummen är Start, Arbete, Dagbok, Inköp och Kontakter, och dessutom Kontroll, med rubriken "Minne och kontroll". Ett rum är en vy som Claude visar inne i samtalet. Där bockar du av, byter datum, skriver för hand och bläddrar mellan poster.

Två rum till är avstängda tills servern namnger dem i `SIDEKICK_ENABLED_ROOMS`: Kommunikation, för de samtal som väntar på dig, och Bibliotek, för det du vill läsa och minnas. Biblioteket finns på `main` men inte i någon release än.

Överst i varje rum finns en remsa med Start, Arbete, Dagbok och Inköp, och en sista ruta, "Mer", som öppnar Kontakter och de två valfria rummen. Så kan du byta rum utan att fråga Claude. "Minne och kontroll", sist i menyn ⋯ i varje rum, öppnar Kontroll på Sidekicks minne.

## Kort i samtalet och helskärm

Ett svar från Claude kan innehålla ett kort: en kompakt ruta med några få rader. Kortet slutar med en länk som öppnar hela rummet, till exempel "Öppna Status". I helskärm ser du hela listan och alla kontroller.

## Ändringar utan nytt svar från Claude

När du trycker i ett rum går ändringen direkt till servern. Du behöver inte vänta på att Claude svarar, och du behöver inte skriva något. När något har ändrats läser de rum som kan visa ändringen om sina data.

Servern kontrollerar varje ändring, oavsett om den kommer från Claude eller från ett rum. Samma regler gäller för båda.

## Dagens tempo

Ovanför nästa steg på Start kan du välja Lugnare, Som vanligt eller Extra energi. Du kan också säga det till Claude. Valet gäller i dag. Bland uppgifter som annars är lika (samma förfallotid, samma prioritet) sätter en lugnare dag dem med mindre tidsuppskattning först och extra energi dem med större. En uppgift utan uppskattning står kvar där den stod, förfallodagar går fortfarande först och inget planeras om. Sidekick sparar bara dagens val: ingen historik, inget i exporten eller i en databasdump. Detta finns på `main` men inte i någon utgåva än.

Du kan säga att en uppgift får flyttas till en annan dag, eller att den ligger fast: välj ⋯ och "Redigera" på uppgiften och svara Ja eller Nej på "Kan flyttas", eller säg det till Claude. Utan ditt besked står det "Vet inte". En lugnare dag visar Start då "Dagens arbetsmängd": hur många uppgifter som förfaller i dag eller tidigare, ungefär hur lång tid de tar och hur många som saknar tidsuppskattning, och en uppgift som kan flyttas, med dess datum, det föreslagna datumet och vad den dagen redan rymmer. "Flytta" flyttar den uppgiften, med Ångra. "Låt ligga kvar" ändrar ingenting, och ingen annan uppgift visas förrän du ber om nästa. Utan lugnare tempo, eller när det inte finns något att föreslå, ser Start ut som vanligt, och Öppna Agenda leder alltid till hela dagen.

Du kan också be Claude göra dagen lättare: Claude kan säga hur mycket uppskattad tid uppgifterna som förfaller i dag eller tidigare blir, hur många som saknar uppskattning, och vilka flyttbara uppgifter som kan flyttas till vilken av de kommande sju dagarna. Claude flyttar en uppgift först när du har sagt ja, högst tre per bekräftelse. En uppgift med klockslag, upprepning, status blockerad eller väntande, eller utan markering, föreslås aldrig, och inte heller en med ett öppet steg som är blockerat eller har ett klockslag i dag eller tidigare. Vill du behålla planen behöver du inte göra något. Tempot väljer du själv: hälsodata leder aldrig till ett förslag. Detta finns på `main` men inte i någon utgåva än.

En lugnare dag får telefonen heller ingen morgonsammanfattning och ingen repetitionspåminnelse. Påminnelser om en uppgifts förfallotid, även dem du har skjutit upp, och testnotisen kommer som vanligt. Inget går förlorat eller skickas i efterhand: uppgifterna och korten finns i appen som förut, och nästa dag är vanlig igen. En påminnelse som skickades innan du valde ligger kvar. Byter du tempo samma dag kommer påminnelserna igen från och med då, men en morgonsammanfattning skickas bara inom två timmar efter sin inställda tid.

## Hälsodata

Servern kan spara en liten mängd hälsodata, så att du kan reflektera över dina dagar: ett värde per dag för sömn, steg,
distans, aktiv tid, träning, vilopuls och pulsvariabilitet, och korta incheckningar, det vill säga frågor som du
besvarar från 1 till 5 om en del av dagen (morgon, mitt på dagen eller kväll). De här funktionerna är till för att du ska kunna reflektera och planera.
De är inte avsedda att diagnostisera, förebygga, övervaka eller behandla något tillstånd.

Du slår på det i Android-appen, under Inställningar och Hälsa. Appen läser dagsvärdena ur Health Connect på Android 9
eller nyare, när du öppnar den, och kan ställa två korta frågor på morgonen och två på kvällen, vid tider som du väljer.
På Android 16, och på Android 14 och 15 med en tillräckligt ny systemuppdatering, är aktiv tid den aktivitet som
Health Connect har mätt; på andra telefoner är den längden på den träning du har registrerat. Vilken behörighet varje
kategori behöver står i [Bygg, installera och para ihop Android](../operate/pair-android.sv.md#hälsodata-från-health-connect).

Start visar sedan nattens sömn och dagens rörelse på en rad, och Hälsa visar de senaste sju dagarna bredvid ditt eget
snitt, utan mål och utan betyg. I appen inne i Claude visar Hälsa det du har sagt ja till att dela med Claude, och inget
annat. Detta finns på `main` men inte i någon utgåva än.

- **Samtycke.** Varje ändamål är avstängt tills du säger ja till dess text: att spara varje kategori, att låta Claude
  läsa mätvärden och att låta Claude läsa dina svar på incheckningarna. Pausar du en kategori stoppas uppladdningarna, och pausar du Claudes åtkomst varken läser eller
  registrerar Claude något.
  Tar du tillbaka samtycket till att spara en kategori raderas dess data. Tar du tillbaka Claudes åtkomst upphör den och
  inget raderas.
- **Lagringstid.** Data sparas i 365 dagar räknat från sin dag, och inget äldre kan läsas.
- **Claude.** Med ditt samtycke kan Claude läsa dagssammanfattningar och incheckningar (`get_health`). Claude kan
  registrera en incheckning som du dikterar (`record_check_in`) när du har sagt ja både till att spara incheckningar
  och till att Claude får tillgång till dem. Du slår på och av Claudes två åtkomster på telefonen eller i appen inne i
  Claude; Claude kan inte göra det själv. Utan samtycket blir svaret att det inte delas. Det Claude har läst skickas
  till modelleverantören, och Sidekick kan inte radera det där.
- **Ingen automatisk påverkan.** Hälsodata ändrar ingen uppgift eller påminnelse, och den går inte till minnet, sökningen,
  pushnotiserna eller automationerna. En anslutning med `automation:run` eller `ai:run` kan inte läsa den, och det kan
  inte heller en konversation som har kört en automation eller ett AI-steg.
- **På servern.** `SIDEKICK_HEALTH_ENABLED=false` stänger av funktionerna (sparad data behålls men spärras), och
  `SIDEKICK_HEALTH_MCP_MEASURED=false` hindrar Claude från att läsa mätvärden vad samtycket än säger. Sidekick krypterar
  inte själva databasen. Funktionerna är avstängda i [jobbprofilen](../start/work-laptop.sv.md#hälsodata).

Backuper och återställningar har egna regler, se [Backup och återställning](../operate/backup-and-restore.sv.md).

## Vad som sparas

Det som sparas är dina poster: uppgifter, inlägg, kontakter och varor. Samtalets text sparas inte automatiskt i Sidekick. Vill du ha kvar något ur samtalet ber du Claude skriva det i dagboken.

## Språk i rummen

Rummens etiketter är svenska som förval. Sätt `SIDEKICK_MCP_APP_LOCALE=en` på servern för engelska.

| Svenska | Engelska |
| --- | --- |
| Start | Home |
| Arbete | Work |
| Dagbok | Journal |
| Inköp | Shopping |
| Kontakter | Contacts |
| Kommunikation | Communications |
| Bibliotek | Library |
| Minne och kontroll | Memory and control |

Android-appen har en egen språkinställning. [Läs mer om språk i rummen, appen och servern](../reference/languages.sv.md).

## Rummen ett i taget

- [Start](start.sv.md)
- [Arbete](work.sv.md)
- [Dagbok](journal.sv.md)
- [Kontakter](contacts.sv.md)
- [Inköp](shopping.sv.md)
- [Kommunikation](communications.sv.md)
- [Bibliotek](library.sv.md)
- [Kontroll och minnet](control-and-memory.sv.md)
- [Android-appen](android-app.sv.md)
- [Idag-widgeten och påminnelserna](today-widget.sv.md)
