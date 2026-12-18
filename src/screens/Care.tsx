import { useNav, type CareMode } from '../App';
import { Seg } from '../components/common';
import { useStore } from '../data/store';
import { useUI } from '../ui';
import { AppointmentsBody } from './Appointments';
import { WeightBody } from './Weight';

export function Care() {
  const { careMode, setCareMode } = useNav();
  const { weights } = useStore();
  const { openWeightEditor, openApptEditor } = useUI();

  return (
    <div className="screen">
      <div className="row">
        <h1>Care</h1>
        {careMode === 'weight' ? (
          <button className="btn primary" onClick={() => openWeightEditor()}>{weights.length ? '+ Add' : '+ Birth weight'}</button>
        ) : (
          <button className="btn primary" onClick={() => openApptEditor()}>+ Add</button>
        )}
      </div>
      <Seg<CareMode>
        options={[{ value: 'weight', label: 'Weight' }, { value: 'appointments', label: 'Appointments' }]}
        value={careMode}
        onChange={setCareMode}
      />
      {careMode === 'weight' ? <WeightBody /> : <AppointmentsBody />}
    </div>
  );
}
