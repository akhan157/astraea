/** The altitude goal. A blank design has none until the user sets one, and clearing it removes the comparison. */
import { useWS } from '../store';
import { OptionalNumberField } from '../kit/Fields';

export function TargetField() {
  const s = useWS();
  return (
    <OptionalNumberField ariaLabel="Target apogee" value={s.design.mission.targetApogeeM} kind="dist" min={10} max={100000} placeholder="No goal"
      onChange={(targetApogeeM) => s.setMission({ targetApogeeM }, 'Target apogee')}
      onClear={() => s.setMission({ targetApogeeM: undefined }, 'Clear target apogee')} />
  );
}
