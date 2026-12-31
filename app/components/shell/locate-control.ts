import { GeolocateControl, type GeolocateControlOptions } from "maplibre-gl";
import { HERE_FOR_MS } from "../../../lib/navigation/here.ts";

/** The location button, which asks again instead of going back to where the passenger was a while ago. */
export class LocateControl extends GeolocateControl {
  private takenAt = 0;

  constructor(options: GeolocateControlOptions) {
    super(options);
    // Some browsers date a position ahead of the clock: then it is as old as when it came.
    this.on("geolocate", ({ timestamp }) => {
      this.takenAt = Math.min(timestamp, Date.now());
    });
  }

  trigger(): boolean {
    // Once the map was moved, the control goes to the last position it had, however old.
    if (this._watchState === "BACKGROUND" && Date.now() - this.takenAt > HERE_FOR_MS) {
      // From this state it turns off, and the call below starts it over.
      this._watchState = "ACTIVE_LOCK";
      super.trigger();
    }
    return super.trigger();
  }
}
