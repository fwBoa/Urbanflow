import { DynamicModule, Type } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AppModule } from './app.module';

type Imported = Type | DynamicModule | Promise<DynamicModule>;

/** Tous les modules de l'application, chacun autant de fois qu'il est configuré. */
async function importedBy(root: Type): Promise<Type[]> {
  const seen = new Set<unknown>();
  const found: Type[] = [];
  const visit = async (item: Imported): Promise<void> => {
    const entry = await item;
    if (!entry || seen.has(entry)) return;
    seen.add(entry);
    const module = 'module' in entry ? entry.module : entry;
    found.push(module);
    const nested = [
      ...((Reflect.getMetadata('imports', module) as Imported[]) ?? []),
      ...(('module' in entry && (entry.imports as Imported[])) || []),
    ];
    for (const child of nested) await visit(child);
  };
  await visit(root);
  return found;
}

describe('AppModule', () => {
  it('starts the scheduler once: twice, every task would run twice', async () => {
    const modules = await importedBy(AppModule);

    expect(modules.filter((module) => module === ScheduleModule)).toHaveLength(
      1,
    );
  });
});
