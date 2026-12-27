/** Flightline: the new front end offered beside the current one. Neon 4's layout, with a new 3D flight and no input shown twice. Layout choices are shared with Neon 4. */
import './flight.css';
import { useEffect } from 'react';
import Neon4, { PanelsContext } from '../neon4/Neon4';
import { FlightViewContext } from '../neon4/StagePane';
import { clearKeptGround, FlightView } from './FlightView';
import { PANELS } from './Panels';

export default function Flightline() {
  useEffect(() => () => clearKeptGround(), []);
  return <PanelsContext.Provider value={PANELS}><FlightViewContext.Provider value={FlightView}><Neon4 /></FlightViewContext.Provider></PanelsContext.Provider>;
}
