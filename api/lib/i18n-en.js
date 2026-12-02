// Angielskie wersje tekstów API widocznych dla użytkownika. Klucz = polski tekst DOKŁADNIE jak w kodzie
// (test api/test/i18n.test.js czyta źródła i pilnuje, że każdy komunikat HttpError / `message:` ma tu wpis).
// {app} → nazwa aplikacji (api/config/app.json). Teksty z liczbami i listami: EN_PATTERNS.
import { SISTER_NAME } from './app.js';

export const EN = {
  // ---- ogólne (lib/http.js, server.js) ----
  'Za duże żądanie.': 'The request is too large.',
  'Niepoprawny JSON.': 'Invalid JSON.',
  'Tylko dla administratora.': 'Administrators only.',
  'Podaj zapytanie.': 'Enter a search phrase.',
  'Niepoprawny kod kreskowy.': 'That barcode is not valid.',
  'Nie znaleziono.': 'Not found.',
  'since: liczba ms.': 'since: a number of milliseconds.',
  'Data: RRRR-MM-DD.': 'Date: YYYY-MM-DD.',
  'Ta kolekcja nie ma dat.': 'This collection has no dates.',
  'items: tablica (maks. 2000).': 'items: an array (2000 at most).',
  // ---- konta, logowanie, hasła (lib/auth.js, server.js) ----
  'Jeśli konto ma ten adres, wysłaliśmy na niego kod.': 'If the account has this address, we’ve sent a code to it.',
  'Wyzwanie wygasło, spróbuj ponownie.': 'The challenge has expired. Try again.',
  'To konto zostało wyłączone.': 'This account has been disabled.',
  'To jedyny sposób logowania – najpierw ustaw hasło.': 'This is your only way to sign in – set a password first.',
  'Nie można wyłączyć administratora.': 'An administrator can’t be disabled.',
  'Administratora usuwa się z jego własnego konta.': 'An administrator can only be deleted from their own account.',
  'Nie ma takiego (nieużytego) kodu.': 'There is no such (unused) code.',
  'Nie udało się zweryfikować passkeya.': 'Your passkey could not be confirmed.',
  'Ten passkey jest już zapisany.': 'This passkey is already saved.',
  'Hasło musi mieć co najmniej 12 znaków.': 'The password must be at least 12 characters long.',
  'Hasło jest za długie.': 'That password is too long.',
  'To hasło jest zbyt popularne albo zbyt proste.': 'That password is too common or too simple.',
  'Hasło nie spełnia zasad.': 'That password doesn’t meet the rules.',
  'Za dużo prób. Spróbuj za chwilę.': 'Too many attempts. Try again in a moment.',
  'Logowanie hasłem zablokowane po zbyt wielu błędach.': 'Password sign-in is locked after too many failed attempts.',
  'Serwer zajęty, spróbuj za chwilę.': 'The server is busy. Try again in a moment.',
  'Podaj nazwę konta.': 'Enter an account name.',
  'Nazwa nie może zawierać „@” (e-mail podaj w osobnym polu).': 'The name can’t contain “@” (enter your e-mail in its own field).',
  'Niepoprawny adres e-mail.': 'That e-mail address is not valid.',
  'Zaakceptuj regulamin, politykę prywatności i przetwarzanie danych o zdrowiu.': 'Accept the Terms, the Privacy policy and the processing of health data.',
  'Za dużo rejestracji z tego adresu. Spróbuj później.': 'Too many sign-ups from this address. Try again later.',
  'Rejestracja ruszy po założeniu konta właściciela.': 'Sign-up opens once the owner’s account has been created.',
  'Rejestracja jest wyłączona.': 'Sign-up is turned off.',
  'Potrzebny jest ważny kod zaproszenia.': 'A valid invite code is required.',
  'Kod zaproszenia nie jest już ważny.': 'That invite code is no longer valid.',
  'Ta nazwa jest już zajęta.': 'That name is already taken.',
  'Ten e-mail jest już używany.': 'That e-mail is already in use.',
  'Obecne hasło jest błędne.': 'Your current password is not right.',
  'Wpisz nazwę konta, aby potwierdzić.': 'Type the account name to confirm.',
  'Konto właściciela nie może zostać usunięte, dopóki istnieją inne konta.': 'The owner’s account can’t be deleted while other accounts exist.',
  'Ostatni administrator nie może odejść, dopóki istnieją inne konta.': 'The last administrator can’t leave while other accounts exist.',
  'Zaloguj się ponownie (passkeyem), aby usunąć konto.': 'Sign in again (with your passkey) to delete the account.',
  'Nie ma takiego konta.': 'There is no such account.',
  'Administrator ustawia własne hasło w ustawieniach.': 'An administrator sets their own password in Settings.',
  'Reset mailem jest niedostępny. Poproś administratora o kod resetu.': 'Reset by e-mail is not available. Ask the administrator for a reset code.',
  'Podaj nazwę (lub e-mail) i kod.': 'Enter your name (or e-mail) and the code.',
  'Kod jest błędny albo wygasł.': 'That code is wrong or has expired.',
  'Konto właściciela już istnieje – skrypt nie zakłada kolejnych kont (rejestracja na stronie).': 'The owner’s account already exists – the script doesn’t create further accounts (sign up in the app).',
  // ---- asystent (assistant/index.js, assistant/config.js) ----
  'Asystent nieskonfigurowany – brak klucza API Claude na serwerze.': 'The assistant is not set up – the server has no Claude API key.',
  'Asystent jest wyłączony w ustawieniach.': 'The assistant is turned off in Settings.',
  'Dzisiejszy limit zapytań do asystenta został wykorzystany.': 'Today’s limit of assistant requests has been used up.',
  'Dzisiejszy limit kosztu asystenta został wykorzystany.': 'Today’s assistant cost limit has been used up.',
  'Dzisiejszy łączny limit kosztu asystenta na serwerze został wykorzystany.': 'Today’s total assistant cost limit for this server has been used up.',
  'Asystent jeszcze odpowiada na poprzednie pytanie.': 'The assistant is still answering your previous request.',
  'Claude odmówił odpowiedzi na ten opis. Spróbuj opisać posiłek inaczej albo dodaj produkty ręcznie.': 'Claude declined to answer this description. Try describing the meal differently or add the foods by hand.',
  'Napisz, co zjadłeś.': 'Write what you ate.',
  'Odpowiedź była za długa. Podziel opis na mniejsze części.': 'The answer was too long. Split the description into smaller parts.',
  'Asystent zwrócił niepoprawną propozycję. Spróbuj jeszcze raz.': 'The assistant returned an invalid proposal. Try again.',
  'Asystent nie przygotował propozycji. Spróbuj opisać posiłek inaczej.': 'The assistant didn’t prepare a proposal. Try describing the meal differently.',
  'Asystent nie skończył w limicie kroków. Podziel opis na mniejsze części.': 'The assistant didn’t finish within the step limit. Split the description into smaller parts.',
  'Klucz API Claude został odrzucony. Sprawdź ANTHROPIC_API_KEY na serwerze.': 'The Claude API key was rejected. Check ANTHROPIC_API_KEY on the server.',
  'Usługa Claude jest chwilowo przeciążona. Spróbuj za chwilę.': 'The Claude service is overloaded right now. Try again in a moment.',
  'Claude nie odpowiedział w czasie. Spróbuj za chwilę.': 'Claude didn’t answer in time. Try again in a moment.',
  'Brak połączenia z usługą Claude.': 'No connection to the Claude service.',
  'Usługa Claude odrzuciła zapytanie (błąd aplikacji).': 'The Claude service rejected the request (application error).',
  'Błąd usługi Claude.': 'Claude service error.',
  'Błąd asystenta.': 'Assistant error.',
  'Pole text: 1–1000 znaków.': 'The text field: 1–1000 characters.',
  'Nieznany posiłek.': 'Unknown meal.',
  'Nieprawidłowe dane.': 'Invalid data.',
  'Klucz API ustawia się w pliku .env (ANTHROPIC_API_KEY) na serwerze, nie w aplikacji.': 'The API key is set in the server’s .env file (ANTHROPIC_API_KEY), not in the app.',
  // ---- łącznik MCP – ekran zgody (mcp/index.js, mcp/oauth.js) ----
  'Ta prośba o połączenie wygasła albo jej nie ma. Zacznij od nowa w aplikacji asystenta.': 'This connection request has expired or doesn’t exist. Start again in the assistant’s app.',
  'Ta prośba o połączenie wygasła. Zacznij od nowa w aplikacji asystenta.': 'This connection request has expired. Start again in the assistant’s app.',
  'Ta prośba o połączenie wygasła.': 'This connection request has expired.',
  'Nie ma takiego połączenia.': 'There is no such connection.',
  'Nieznany klient (client_id). Dodaj łącznik ponownie w aplikacji asystenta.': 'Unknown client (client_id). Add the connector again in the assistant’s app.',
  'Adres powrotu (redirect_uri) nie należy do tego klienta.': 'The return address (redirect_uri) doesn’t belong to this client.',
  // ---- integracja z aplikacją siostrzaną (lib/modules.js) ----
  [`Integracja z ${SISTER_NAME} jest wyłączona.`]: `The ${SISTER_NAME} integration is turned off.`
};

// Fragmenty opisów złego rekordu (lib/collections.js) – komunikat techniczny „Rekord N: …”.
const RECORD = {
  'nie jest obiektem': 'is not an object', 'zły id': 'bad id', 'zły _ts': 'bad _ts', 'deleted musi być boolean': 'deleted must be a boolean',
  'za duży': 'too large', 'zła data': 'bad date', 'zły posiłek': 'bad meal', 'zła nazwa': 'bad name', 'zła ilość': 'bad quantity',
  'zła jednostka': 'bad unit', 'złe grams': 'bad grams', 'złe wartosci': 'bad wartosci', 'złe na100': 'bad na100', 'zły ean': 'bad ean',
  'złe porcje': 'bad porcje', 'złe skladniki': 'bad skladniki', 'zły rodzaj': 'bad rodzaj', 'zła wartosc': 'bad wartosc',
  'profil: value musi być obiektem': 'profil: value must be an object', 'jezyk: pl albo en': 'jezyk: pl or en'
};
export const EN_PATTERNS = [
  [/^Rekord (\d+): (.*)$/, m => `Record ${m[1]}: ${RECORD[m[2]] || m[2].replace(/^profil: nieznane pole /, 'profil: unknown field ').replace(/^profil: złe pole /, 'profil: bad field ')}`],
  [/^Nieprawidłowe wartości: (.*)$/, m => `Invalid values: ${m[1]}`],
  [/^Limit wyższy niż ustawiony przez administratora serwera: (.*)$/, m => `The limit is higher than the one set by the server administrator: ${m[1]}`]
];
