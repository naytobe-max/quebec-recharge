"""Génère des données de test synthétiques (format identique aux vraies sources)."""
import csv, json, random, sys, os
random.seed(7)
out = sys.argv[1]
os.makedirs(out, exist_ok=True)
head = ["Nom de la borne de recharge","Nom du parc","Adresse","Rue","Suite","Ville","Province","Code Postal","Région",
        "Niveau de recharge","Latitude","Longitude","Coût","Mode de tarification","Type d'emplacement","Puissance (kW)"]
cities = [("Repentigny",45.742,-73.450,"Lanaudière","J6A"),("Montréal",45.508,-73.587,"Montréal","H2X"),
          ("Laval",45.570,-73.720,"Laval","H7A"),("Québec",46.813,-71.208,"Capitale-Nationale","G1R"),
          ("Terrebonne",45.700,-73.647,"Lanaudière","J6W"),("Sherbrooke",45.404,-71.892,"Estrie","J1H"),
          ("Gatineau",45.477,-75.701,"Outaouais","J8X"),("Trois-Rivières",46.343,-72.543,"Mauricie","G9A"),
          ("Baie-Comeau",49.221,-68.150,"Côte-Nord","G4Z")]
rows = []
n = 0
for city, la, lo, reg, fsa in cities:
    for i in range(45):
        n += 1
        plat, plon = la + random.uniform(-.05,.05), lo + random.uniform(-.07,.07)
        park = f"{city} - Stationnement {i+1}"
        fast = random.random() < .18
        nports = random.choice([1,2,2,4])
        for k in range(nports):
            if fast:
                kw = random.choice([24,50,100,180]); level="BRCC"; mode="par palier (à partir de)"
                cost = {24:8.14,50:13.8,100:17,180:19.22}[kw]
            else:
                kw = random.choice([6.2,7.2]); level="Niveau 2"
                r = random.random()
                if r < .1: mode, cost = "par heure", 0
                elif r < .25: mode, cost = "par session", random.choice([2.5,3,5])
                else: mode, cost = "par heure", random.choice([1,1.1,1.5,2,2.5,3])
            rows.append([f"CE{city[:2].upper()}-{n:04d}{k}", park, f"{100+i} Rue Principale {city} QC {fsa} 1A{i%10}",
                         f"{100+i} Rue Principale","",city,"QC",f"{fsa} 1A{i%10}",reg,level,
                         f"{plat:.6f}",f"{plon:.6f}",cost,mode,"stationnement" if i%3 else "",kw])
# entrée piégée (test XSS)
rows.append(["CEX-9999","<img src=x onerror=alert(1)>Parc \"test\"","<script>alert(2)</script>","","","Repentigny","QC","J6A 1A1",
             "Lanaudière","Niveau 2","45.7450","-73.4480","1","par heure","",7.2])
with open(os.path.join(out,"ce.csv"),"w",newline="",encoding="utf-8-sig") as f:
    w = csv.writer(f, quoting=csv.QUOTE_ALL); w.writerow(head); w.writerows(rows)

def poi(i, title, la, lo, town, prov, pc, op, usage, cost, conns, verified="2025-06-01"):
    return {"ID": i, "AddressInfo": {"Title": title, "AddressLine1": f"{i} boul. Test", "Town": town,
            "StateOrProvince": prov, "Postcode": pc, "Latitude": la, "Longitude": lo},
            "OperatorInfo": {"Title": op}, "UsageType": {"Title": usage}, "UsageCost": cost,
            "StatusType": {"IsOperational": True}, "DateLastVerified": verified + "T00:00:00Z",
            "Connections": [{"ConnectionType": {"Title": t}, "PowerKW": kw, "Quantity": q} for t, kw, q in conns]}
ocm = [
  poi(1,"Galeries Rive-Nord",45.7480,-73.4630,"Repentigny","QC","J6A 5N4","FLO","Public","$1.00/h",[("J1772 (Type 1)",7,2)]),
  poi(2,"Electrify Canada - Repentigny",45.7530,-73.4720,"Repentigny","Québec","J6A 8J3","Electrify Canada","Public","0.60$/kWh",[("CCS (Type 1)",150,4),("CHAdeMO",50,1)]),
  poi(3,"Supercharger Repentigny",45.7600,-73.4500,"Repentigny","Quebec","J6A","Tesla (Tesla-only charging)","Public - Membership Required","",[("Tesla (NACS / J3400)",250,8)]),
  poi(4,"Hôtel <b>gras</b> <img src=x onerror=alert(3)>",45.7300,-73.4800,"Repentigny","QC","J5Y","(Unknown Operator)","Private - For Staff, Visitors or Customers","Free",[("J1772",6.6,2)]),
  poi(5,"Ottawa Downtown",45.4215,-75.6972,"Ottawa","ON","K1P 1J1","FLO","Public","$2/h",[("J1772",7,2)]),
  poi(6,"Doublon CE",45.7451,-73.4481,"Repentigny","QC","J6A","Circuit électrique","Public","",[("J1772",7.2,1)]),
  poi(7,"Gatineau Centre",45.4790,-75.7010,"Gatineau","","J8X 2K1","ChargePoint","Public - Pay At Location","Varies by time",[("J1772",6.6,4)]),
  poi(8,"Arena =HYPERLINK(\"x\")",45.7700,-73.4400,"Repentigny","QC","J6A","Petro-Canada","Public","0,55 $/kWh",[("CCS (Type 1)",50,1)]),
]
json.dump(ocm, open(os.path.join(out,"ocm.json"),"w"))
print(len(rows), "lignes CE,", len(ocm), "fiches OCM")
