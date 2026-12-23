/** Neon 5: Neon 4 as it is, with a new 3D flight. Layout choices are shared with Neon 4. */
import './flight.css';
import Neon4 from '../neon4/Neon4';
import { FlightViewContext } from '../neon4/StagePane';
import { FlightView } from './FlightView';

export default function Neon5() {
  return <FlightViewContext.Provider value={FlightView}><Neon4 /></FlightViewContext.Provider>;
}
