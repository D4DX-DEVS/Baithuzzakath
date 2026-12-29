/**
 * One-shot backfill: put districts that have no parent state under a state.
 *
 * The web ERP used to create districts without a state, and a beneficiary can
 * only be added in a district that has one ("Invalid location hierarchy").
 * Beneficiaries and applications saved in those districts have an empty state
 * too; they get the state of their district.
 *
 * Usage:
 *   node src/scripts/backfillDistrictState.js                     # dry run
 *   node src/scripts/backfillDistrictState.js --apply             # write
 *   node src/scripts/backfillDistrictState.js --state=TN --apply  # another state (default: KL)
 */
require('dotenv').config();
const mongoose = require('mongoose');

const run = async () => {
  const apply = process.argv.includes('--apply');
  const code = (process.argv.find(a => a.startsWith('--state=')) || '--state=KL').split('=')[1].toUpperCase();

  await mongoose.connect(process.env.MONGODB_URI);
  const Location = require('../models/Location');
  const Beneficiary = require('../models/Beneficiary');
  const Application = require('../models/Application');
  console.log(`Database: ${mongoose.connection.name}${apply ? '' : ' (dry run, nothing is written)'}\n`);

  const state = await Location.findOne({ type: 'state', code }).lean();
  if (!state) {
    const states = await Location.find({ type: 'state' }).select('name code').lean();
    throw new Error(`No state with code ${code}. States: ${states.map(s => `${s.name} (${s.code})`).join(', ') || 'none'}`);
  }

  const orphans = await Location.find({ type: 'district', parent: null }).select('name code').sort({ name: 1 }).lean();
  orphans.forEach(d => console.log(`  ${d.name} (${d.code}) -> ${state.name}`));
  const orphanIds = orphans.map(d => d._id);
  if (apply) {
    await Location.updateMany({ _id: { $in: orphanIds }, parent: null }, { $set: { parent: state._id } });
  }
  console.log(`${apply ? 'Updated' : 'Would update'} ${orphans.length} district(s).`);

  // Records of every district, not only the ones above: a district may have been
  // given its state by hand since. In a dry run the orphans still have no parent.
  const districts = await Location.find({ type: 'district' }).select('parent').lean();
  for (const Model of [Beneficiary, Application]) {
    let count = 0;
    for (const district of districts) {
      const filter = { district: district._id, state: null };
      if (apply) {
        const result = await Model.updateMany(filter, { $set: { state: district.parent } }, { timestamps: false });
        count += result.modifiedCount;
      } else {
        count += await Model.countDocuments(filter).setOptions({ bypassFranchise: true });
      }
    }
    console.log(`${apply ? 'Updated' : 'Would update'} ${count} ${Model.collection.name} without a state.`);
  }

  await mongoose.disconnect();
};

run().catch(err => {
  console.error(err.message);
  process.exit(1);
});
