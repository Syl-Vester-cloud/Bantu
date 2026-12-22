import { prisma } from '../src/config/database.js';
import registry from '../data/african-heritage-starter.json' with { type: 'json' };

const slugify = (value) => value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function main() {
  const kingdomIds = new Map();
  for (const item of registry.kingdoms) {
    const record = await prisma.kingdom.upsert({
      where: { slug: item.slug },
      update: { name: item.name, description: item.description, countryCode: item.countryCode },
      create: { ...item, status: 'PENDING' }
    });
    kingdomIds.set(item.name, record.id);
  }
  const tribeKingdoms = { Baganda: 'Buganda', Asante: 'Asante' };
  for (const [name, countryCode] of registry.tribes) {
    const slug = slugify(`${name}-${countryCode}`);
    const kingdomId = tribeKingdoms[name] ? kingdomIds.get(tribeKingdoms[name]) : null;
    await prisma.tribe.upsert({
      where: { slug },
      update: { name, countryCode, ...(kingdomId ? { kingdomId } : {}) },
      create: { name, slug, countryCode, kingdomId, status: 'PENDING' }
    });
  }

  // Source-backed current monarch entries. These are verified only because
  // the cited official palace/government pages identify the incumbent.
  const verifiedLeaders = [
    { kingdom: 'Buganda', title: 'KING', leaderName: 'Ronald Muwenda Mutebi II', sourceUrl: 'https://buganda.or.ug/kabaka/' },
    { kingdom: 'Buganda', title: 'QUEEN', leaderName: 'Sylvia Nagginda', description: 'Nnaabagereka (Queen of Buganda).', sourceUrl: 'https://buganda.or.ug/' },
    { kingdom: 'Asante', title: 'KING', leaderName: 'Otumfuo Osei Tutu II', sourceUrl: 'https://manhyiapalace.org/royals/asantehene' },
    { kingdom: 'Asante', title: 'QUEEN', leaderName: 'Nana Yaa Akyaa II', description: 'Asantehemaa (Queen Mother), enstooled in July 2026.', sourceUrl: 'https://manhyiapalace.org/2026/07/asantehene-formally-announces-asantehemaas-enstoolment/' },
    { kingdom: 'Morocco', title: 'KING', leaderName: 'Mohammed VI', sourceUrl: 'https://maroc.ma/en/morocco/biography-hm-king-mohammed-vi' },
    { kingdom: 'Lesotho', title: 'KING', leaderName: 'Letsie III', sourceUrl: 'https://www.gov.ls/office-of-the-king/' },
    { kingdom: 'Eswatini', title: 'KING', leaderName: 'Mswati III', sourceUrl: 'https://www.gov.sz/index.php/choosing-a-king' }
  ];
  for (const leader of verifiedLeaders) {
    const kingdomId = kingdomIds.get(leader.kingdom);
    await prisma.kingdom.update({ where: { id: kingdomId }, data: { status: 'VERIFIED' } });
    const existing = await prisma.kingdomLeadership.findFirst({ where: { kingdomId, title: leader.title, leaderName: leader.leaderName } });
    if (existing) {
      await prisma.kingdomLeadership.update({ where: { id: existing.id }, data: { status: 'VERIFIED', verifiedAt: new Date(), sourceUrl: leader.sourceUrl, description: leader.description || null } });
    } else {
      await prisma.kingdomLeadership.create({ data: { kingdomId, title: leader.title, leaderName: leader.leaderName, description: leader.description || null, status: 'VERIFIED', verifiedAt: new Date(), sourceUrl: leader.sourceUrl } });
    }
  }
  for (const leader of registry.nationalLeaders || []) {
    await prisma.nationalLeader.upsert({
      where: { countryCode: leader.countryCode },
      update: {
        countryName: leader.countryName,
        leaderName: leader.leaderName,
        officeTitle: leader.officeTitle,
        sourceUrl: leader.sourceUrl,
        status: 'VERIFIED',
        verifiedAt: new Date()
      },
      create: {
        ...leader,
        status: 'VERIFIED',
        verifiedAt: new Date()
      }
    });
  }
  console.log(`Seeded ${registry.kingdoms.length} kingdom entries, ${registry.tribes.length} tribe/people entries and ${(registry.nationalLeaders || []).length} national leaders.`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => { await prisma.$disconnect(); });
