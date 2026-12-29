/**
 * The Islamic-school version of the demo data (npm run db:demo-school -- <CODE> --islamic):
 * the same records and story as the standard demo, with Muslim families and
 * pupils, mostly Muslim staff (two Christian teachers remain), two Islamic
 * Studies teachers, and Qur'an, Arabic and Islamic Studies for JSS and SS.
 */
import { demo } from "./demo-config";

/** Standard demo name -> Islamic demo name. Pupils by "First Last", adults with their title. */
const ALIAS: Record<string, string> = {
  // Families
  "Eze family": "Abdullahi family", "Adeyemi family": "Oyewole family", "Okonkwo family": "Sulaimon family",
  "Okoro family": "Yusuf family", "Adewale family": "Raji family", "Nwachukwu family": "Mohammed family",
  "Ogunleye family": "Salami family", "Etim family": "Garba family",
  // Parents and guardians
  "Mr. Chukwuemeka Eze": "Mr. Kabiru Abdullahi", "Mrs. Funmilayo Adeyemi": "Mrs. Rukayat Oyewole",
  "Mr. Ifeanyi Okonkwo": "Mr. Ismail Sulaimon", "Mrs. Ronke Balogun": "Mrs. Basirat Balogun", "Mrs. Ada Okoro": "Mrs. Hafsat Yusuf",
  "Mr. Kunle Adewale": "Mr. Abdulganiyu Raji", "Dr. Obiora Nwachukwu": "Dr. Abdulrahman Mohammed",
  "Mrs. Bisola Ogunleye": "Mrs. Sekinat Salami", "Mr. Bassey Etim": "Mr. Abubakar Garba",
  // Pupils (gender kept)
  "Bolu Balogun": "Ridwan Balogun", "Amara Okoro": "Amina Yusuf", "Tobi Adewale": "Abdulmalik Raji", "David Etim": "Umar Garba",
  "Kelechi Okonkwo": "Khalid Sulaimon", "Ayomide Ogunleye": "Rofiat Salami", "Chiamaka Nwachukwu": "Khadijah Mohammed",
  "Chidera Eze": "Nafisat Abdullahi", "Segun Lawal": "Sodiq Lawal", "Ebuka Okoro": "Bilal Yusuf", "Victor Etim": "Hamza Garba",
  "Precious Adewale": "Habibat Raji", "Obinna Eze": "Muhammad Abdullahi", "Damilola Ogunleye": "Mutiat Salami",
  "Ngozi Okonkwo": "Zulaikha Sulaimon", "Tunde Lawal": "Taofeek Lawal", "Ifeoma Nwachukwu": "Firdaus Mohammed",
  "Yemi Balogun": "Idris Balogun", "Grace Etim": "Ruqayyah Garba", "Tolu Adeyemi": "Saudat Oyewole", "Emeka Okoro": "Abdulazeez Yusuf",
  "Kunle Adewale": "Qudus Raji", "Chinedu Nwachukwu": "Nasir Mohammed", "Folasade Ogunleye": "Faridah Salami",
  "Samuel Lawal": "Suleiman Lawal", "Blessing Okonkwo": "Barakat Sulaimon",
  // Staff (Mrs. Ngozi Okafor and Miss Grace Danjuma stay: the school's two Christian teachers)
  "Tunde Bakare": "Tajudeen Bakare", "Mr. Tunde Bakare": "Mr. Tajudeen Bakare",
  "Kemi Olatunji": "Halimat Olatunji", "Emeka Nwosu": "Shehu Danladi",
  // Demo login addresses (the part before the @)
  "eze.family": "abdullahi.family", "adeyemi.family": "oyewole.family", "tunde.bakare": "tajudeen.bakare",
};

export function applyIslamicProfile() {
  demo.profile = "islamic";
  demo.alias = ALIAS;
}
