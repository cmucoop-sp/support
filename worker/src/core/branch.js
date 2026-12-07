const MEDIA_BRANCHES = ['center', 's1'];

function normBranch(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  return s === 's1' ? 's1' : 'center';
}

function branchOf(C) {
  return normBranch(C && C.branch);
}

function branchKey(C, key) {
  return branchOf(C) === 's1' ? 'S1:' + key : key;
}

function branchLabel(C) {
  return branchOf(C) === 's1' ? 'S1' : 'Center';
}

function branchLogSuffix(C) {
  return branchOf(C) === 's1' ? ' [S1]' : '';
}

export { MEDIA_BRANCHES, normBranch, branchOf, branchKey, branchLabel, branchLogSuffix };
