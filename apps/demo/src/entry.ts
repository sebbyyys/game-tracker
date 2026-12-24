// Order matters: the fetch bridge must be in place before the app makes its first request.
import "./bridge.ts";
import "./banner.ts";
import "./covers.ts";
import "./picker.ts";
import "../../web/src/main.tsx";
