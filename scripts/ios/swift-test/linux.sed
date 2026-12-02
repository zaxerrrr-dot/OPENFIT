# Kopia kodu aplikacji do sprawdzenia typów na Linuksie: bez importów Apple, bez @objc
# (brak środowiska Objective-C), bez public/open (zaślepki są wewnętrzne).
/^import (Capacitor|HealthKit|UIKit)$/d
s/@objc(\([A-Za-z]+\))? ?//
s/(^|[[:space:]])(public|open) /\1/g
s/NSSortDescriptor\(key:/linuxSortDescriptor(key:/g
