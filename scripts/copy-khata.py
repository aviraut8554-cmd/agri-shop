# Copies openDocsFrom from src/lib/khata.ts into the push server function, so both work out dues the same way.
s = open("src/lib/khata.ts").read()
body = s[s.index("export interface OpenDoc"):s.index("/** Party ledger.")]
hdr = open("supabase/functions/kisan-push/khata.ts").read().split("export interface OpenDoc")[0]
open("supabase/functions/kisan-push/khata.ts", "w").write(hdr + body)
