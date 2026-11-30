const notConfigured = {
  status: "error" as const,
  message: "Newton is not configured",
  httpStatus: 503,
};

export const postNewtonTraverses = vi.fn(
  async (_missionId: number, traverses: NewtonTraversePostData[]) =>
    traverses.map((): NewtonTraverseSubmitResponse => notConfigured)
);

export const getNewtonTraverses = vi.fn(async (_missionId: number, traverseIds: string[]) =>
  traverseIds.map((): NewtonTraverseResultResponse => notConfigured)
);
