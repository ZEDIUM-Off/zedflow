// Pagination is deliberately numbered-page only. Host URLs never become VM call arguments.
export const paginationExpression = `(listForRepo) => {
  const iterator = async function* (method, params) {
    if (arguments.length > 2 || method !== listForRepo || !params || typeof params !== 'object') {
      throw Error('Only paginate.iterator(rest.issues.listForRepo, params) is supported');
    }
    let page = params.page ?? 1;
    if (!Number.isSafeInteger(page) || page < 1) throw Error('Invalid page');
    for (let count = 0; count < 100; count++) {
      const result = await method({...params,page});
      if (!Array.isArray(result.data)) throw Error('Expected an array page');
      yield result;
      const next = result.headers.link?.split(',').find(link => /rel="next"/.test(link));
      if (!next) return;
      const target = Number(next.match(/[?&]page=(\\d+)/)?.[1]);
      if (target !== page + 1) throw Error('Unsupported pagination link');
      page = target;
    }
    throw Error('SDK pagination page budget exceeded');
  };
  const paginate = async (...args) => {
    if (args.length !== 2) throw Error('Pagination callbacks and options are unsupported');
    const rows = [];
    for await (const page of iterator(...args)) rows.push(...page.data);
    return rows;
  };
  paginate.iterator = iterator;
  return paginate;
}`;

export const paginationDeclaration = `paginate: {
  (method: typeof PLACEHOLDER.rest.issues.listForRepo, params: Parameters<typeof PLACEHOLDER.rest.issues.listForRepo>[0]): Promise<Awaited<ReturnType<typeof PLACEHOLDER.rest.issues.listForRepo>>['data']>;
  iterator(method: typeof PLACEHOLDER.rest.issues.listForRepo, params: Parameters<typeof PLACEHOLDER.rest.issues.listForRepo>[0]): AsyncGenerator<Awaited<ReturnType<typeof PLACEHOLDER.rest.issues.listForRepo>>>;
}`;
